package oad

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"sort"
	"strings"
	"unicode/utf8"
)

// 把一个目录发布成作品（给 CI 用，docs/m5-contract.md §7）。四种语言行为一样：
//   - 跳过 . 开头的文件和目录（还有符号链接）；路径用 /，按路径排；
//   - 按扩展名分：html、css、js、json、svg、md……按 UTF-8 文本发（content），别的按 base64 发（content_base64）；
//     扩展名像文本、内容不是 UTF-8 的也按二进制发；
//   - 单个文件超过 MaxFileSize（默认 100 MB）时不发请求，返回 *FileTooLargeError；
//   - 不给 ArtifactID 就新建；给了就带 BaseVersion 发新版本，中间有人发过新版本时是 409 version_conflict，
//     APIError.Detail("live_version", &v) 拿到最新版本号。

// TextExtensions 是 PublishDir 按 UTF-8 文本发的扩展名（不带点，小写）；别的按 base64 发。
var TextExtensions = map[string]bool{
	"html": true, "htm": true, "css": true, "js": true, "mjs": true, "cjs": true, "jsx": true, "ts": true, "tsx": true,
	"json": true, "map": true, "webmanifest": true, "txt": true, "md": true, "csv": true, "tsv": true, "svg": true,
	"xml": true, "yaml": true, "yml": true, "toml": true,
}

// DefaultMaxFileSize 是 PublishDir 单个文件默认的上限：100 MB，和服务器的 OAD_MAX_UPLOAD_MB 默认值一样。
const DefaultMaxFileSize int64 = 100 << 20

// FileTooLargeError：PublishDir 时有个文件太大（没发请求）。Path 是目录里的相对路径，Size、Limit 是字节。
type FileTooLargeError struct {
	Path        string
	Size, Limit int64
}

func (e *FileTooLargeError) Error() string {
	return fmt.Sprintf("oad: %s 有 %.1f MB，超过了单个文件的上限 %.1f MB（MaxFileSize）", e.Path, float64(e.Size)/(1<<20), float64(e.Limit)/(1<<20))
}

// PublishDirParams 是 PublishDir 的参数，都可以不给。
type PublishDirParams struct {
	// ArtifactID 给了就发新版本，不给新建。
	ArtifactID string
	// BaseVersion 是发新版本时作品现在的 live_version（必填）。
	BaseVersion int64
	// Workspace 新建时放在哪个工作区，不给是 DefaultWorkspace。
	Workspace string
	// Type 新建时从哪个类型建；Title、ParentID 新建时用。
	Type, Title, ParentID string
	// Label 是这个版本的标签（比如提交号）。
	Label string
	// Capabilities 声明的能力，比如 {"state": {}}；nil 不发。
	Capabilities map[string]any
	// Mode 是发新版本的方式，默认 replace（目录就是作品的全部）；patch 只加、只换文件。
	Mode PublishMode
	// MaxFileSize 单个文件最多多大（字节），0 是 DefaultMaxFileSize。
	MaxFileSize int64
}

// ReadArtifactDir 读出目录里要发的文件（规则见 PublishDir），按路径排。
func ReadArtifactDir(dir string, maxFileSize int64) ([]FileInput, error) {
	if maxFileSize <= 0 {
		maxFileSize = DefaultMaxFileSize
	}
	var out []FileInput
	root := os.DirFS(dir)
	err := fs.WalkDir(root, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if p == "." {
			return nil
		}
		if strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.Type()&fs.ModeSymlink != 0 || !(d.IsDir() || d.Type().IsRegular()) {
			return nil
		}
		if d.IsDir() {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if info.Size() > maxFileSize {
			return &FileTooLargeError{Path: p, Size: info.Size(), Limit: maxFileSize}
		}
		data, err := fs.ReadFile(root, p)
		if err != nil {
			return err
		}
		ext := strings.ToLower(strings.TrimPrefix(path.Ext(p), "."))
		if TextExtensions[ext] && utf8.Valid(data) {
			out = append(out, FileInput{Path: p, Content: Some(string(data))})
		} else {
			out = append(out, FileInput{Path: p, ContentBase64: Some(base64.StdEncoding.EncodeToString(data))})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, nil
}

// PublishDir 把目录 dir 发布成作品：不给 ArtifactID 新建，给了带 BaseVersion 发新版本。返回发布后的作品。
//
//	art, err := client.PublishDir(ctx, "dist", oad.PublishDirParams{Title: "周报"})
//	art, err = client.PublishDir(ctx, "dist", oad.PublishDirParams{ArtifactID: art.ID, BaseVersion: art.LiveVersion, Label: sha})
func (c *Client) PublishDir(ctx context.Context, dir string, params PublishDirParams) (*ArtifactView, error) {
	files, err := ReadArtifactDir(dir, params.MaxFileSize)
	if err != nil {
		return nil, err
	}
	if len(files) == 0 {
		return nil, fmt.Errorf("oad: %s 里没有要发布的文件（. 开头的不算）", dir)
	}
	opt := func(s string) Opt[string] {
		if s == "" {
			return Opt[string]{}
		}
		return Some(s)
	}
	var caps Opt[map[string]any]
	if params.Capabilities != nil {
		caps = Some(params.Capabilities)
	}
	if params.ArtifactID == "" {
		ws := params.Workspace
		if ws == "" {
			if ws, err = c.DefaultWorkspace(ctx); err != nil {
				return nil, err
			}
		}
		return c.Artifacts.Create(ctx, ws, ArtifactsCreateParams{
			Files: Some(files), Type: opt(params.Type), Title: opt(params.Title), ParentID: opt(params.ParentID),
			Label: opt(params.Label), Capabilities: caps,
		})
	}
	if params.BaseVersion <= 0 {
		return nil, errors.New("oad: PublishDir 发新版本要给 BaseVersion（作品现在的 live_version）")
	}
	mode := params.Mode
	if mode == "" {
		mode = PublishModeReplace
	}
	if _, err := c.Artifacts.Publish(ctx, params.ArtifactID, ArtifactsPublishParams{
		BaseVersion: params.BaseVersion, Files: Some(files), Label: opt(params.Label), Capabilities: caps, Mode: Some(mode),
	}); err != nil {
		return nil, err
	}
	return c.Artifacts.Get(ctx, params.ArtifactID)
}
