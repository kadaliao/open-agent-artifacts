//! 把网页构建产物（apps/web/dist）打进二进制：能压缩的文件只放 brotli 一份（不放原文和 gzip，省 2.7MB；
//! 不支持 br 的客户端由服务器现解、现压 gzip），图片、字体这类本来就压缩过的放原文。生成一张表给 src/web.rs 用。
//!
//! 内置的作品类型（仓库的 `types/<id>/`）同样打进去，生成另一张表给 src/types.rs 用；`types/` 是空的（或者没有）也能编译。
use std::fmt::Write as _;
use std::io::Write as _;
use std::path::{Path, PathBuf};

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            files(&p, out);
        } else {
            out.push(p);
        }
    }
}

fn compressible(mime: &str) -> bool {
    mime.starts_with("text/")
        || mime.contains("javascript")
        || mime.contains("json")
        || mime.contains("xml")
        || mime == "application/wasm"
        || mime == "image/svg+xml"
        || mime == "application/manifest+json"
}

/// 压一份 brotli；能压缩、压得下 10% 以上的才用。返回表里的 (raw, br) 两项。
fn pack(data: &[u8], mime: &str, dir: &Path, name: &str) -> (String, String) {
    if compressible(mime) && data.len() > 256 {
        let mut b = Vec::new();
        {
            let mut w = brotli::CompressorWriter::new(&mut b, 1 << 16, 11, 22);
            w.write_all(data).unwrap();
        }
        if b.len() * 10 < data.len() * 9 {
            let bp = dir.join(format!("{name}.br"));
            std::fs::write(&bp, &b).unwrap();
            return (
                "None".into(),
                format!("Some(include_bytes!({:?}))", bp.display().to_string()),
            );
        }
    }
    let rp = dir.join(format!("{name}.raw"));
    std::fs::write(&rp, data).unwrap();
    (
        format!("Some(include_bytes!({:?}))", rp.display().to_string()),
        "None".into(),
    )
}

/// `types/` 下每个子目录是一个类型（以 `.` 开头的文件、目录跳过）。表按目录、路径排。
fn bundle_types(out: &Path) {
    let root = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../types");
    println!("cargo:rerun-if-changed={}", root.display());
    let blobs = out.join("types");
    let _ = std::fs::remove_dir_all(&blobs);
    std::fs::create_dir_all(&blobs).unwrap();
    let mut dirs: Vec<PathBuf> = std::fs::read_dir(&root)
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .filter(|p| !p.file_name().unwrap().to_string_lossy().starts_with('.'))
                .collect()
        })
        .unwrap_or_default();
    dirs.sort();
    let mut table = String::from("&[\n");
    let mut n = 0;
    for d in dirs {
        let dir = d.file_name().unwrap().to_string_lossy().into_owned();
        let mut list = Vec::new();
        files(&d, &mut list);
        let mut list: Vec<(String, PathBuf)> = list
            .into_iter()
            .map(|p| {
                let rel = p
                    .strip_prefix(&d)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                (rel, p)
            })
            .filter(|(rel, _)| !rel.split('/').any(|seg| seg.starts_with('.')))
            .collect();
        list.sort();
        for (rel, p) in list {
            println!("cargo:rerun-if-changed={}", p.display());
            let Ok(data) = std::fs::read(&p) else {
                continue;
            };
            let mime = mime_guess::from_path(&p)
                .first_or_octet_stream()
                .to_string();
            let (raw, br) = pack(&data, &mime, &blobs, &n.to_string());
            n += 1;
            writeln!(
                table,
                "    TypeAsset {{ dir: {dir:?}, path: {rel:?}, raw: {raw}, br: {br} }},"
            )
            .unwrap();
        }
    }
    table.push(']');
    std::fs::write(out.join("types_assets.rs"), table).unwrap();
}

fn main() {
    let dist =
        PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../apps/web/dist");
    println!("cargo:rerun-if-changed={}", dist.display());
    println!("cargo:rerun-if-changed=build.rs");
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    bundle_types(&out);
    let blobs = out.join("web");
    let _ = std::fs::remove_dir_all(&blobs);
    std::fs::create_dir_all(&blobs).unwrap();
    let mut list = Vec::new();
    files(&dist, &mut list);
    list.sort();
    let mut table = String::from("&[\n");
    for (i, p) in list.iter().enumerate() {
        println!("cargo:rerun-if-changed={}", p.display());
        let rel = p
            .strip_prefix(&dist)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        // 网页正在重新构建时文件可能刚被删掉：跳过（构建完 dist 变了会再跑一次）
        let Ok(data) = std::fs::read(p) else { continue };
        let mime = mime_guess::from_path(p).first_or_octet_stream().to_string();
        let mime = if mime.starts_with("text/") || mime.contains("javascript") {
            format!("{mime}; charset=utf-8")
        } else {
            mime
        };
        let etag: String = {
            use sha2::Digest;
            sha2::Sha256::digest(&data)[..12]
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect()
        };
        let (mut raw, mut br) = ("None".to_string(), "None".to_string());
        let mut done = false;
        if compressible(&mime) && data.len() > 256 {
            let mut b = Vec::new();
            {
                let mut w = brotli::CompressorWriter::new(&mut b, 1 << 16, 11, 22);
                w.write_all(&data).unwrap();
            }
            // 压不下多少的就放原文
            if b.len() * 10 < data.len() * 9 {
                let bp = blobs.join(format!("{i}.br"));
                std::fs::write(&bp, &b).unwrap();
                br = format!("Some(include_bytes!({:?}))", bp.display().to_string());
                done = true;
            }
        }
        if !done {
            let rp = blobs.join(format!("{i}.raw"));
            std::fs::write(&rp, &data).unwrap();
            raw = format!("Some(include_bytes!({:?}))", rp.display().to_string());
        }
        writeln!(
            table,
            "    Asset {{ path: {rel:?}, mime: {mime:?}, etag: {etag:?}, len: {}, raw: {raw}, br: {br} }},",
            data.len()
        )
        .unwrap();
    }
    table.push(']');
    std::fs::write(out.join("web_assets.rs"), table).unwrap();
}
