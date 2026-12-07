//! 读用户配置的环境变量（docs/m6-contract.md §2）：新名字 `OAA_<名字>` 优先，旧名字 `OAD_<名字>` 继续认。
//! 空值算没设。只读不写；命令行程序在 `main` 开头用 [`copy_old_names`] 给只认一个名字的 clap 补上新名字。

/// 新名字的前缀。
pub const PREFIX: &str = "OAA_";
/// 旧名字的前缀（0.5.x 期间继续认，不算废弃）。
pub const OLD_PREFIX: &str = "OAD_";

/// 去掉前缀：`OAA_PORT`、`OAD_PORT`、`PORT` 都是 `PORT`。
pub fn suffix(name: &str) -> &str {
    name.strip_prefix(PREFIX)
        .or_else(|| name.strip_prefix(OLD_PREFIX))
        .unwrap_or(name)
}

/// 读一项配置：先 `OAA_<名字>`，再 `OAD_<名字>`。`name` 写 `DATABASE_URL` 或者带哪个前缀都行；空值算没设。
pub fn var(name: &str) -> Option<String> {
    let s = suffix(name);
    [PREFIX, OLD_PREFIX].iter().find_map(|p| {
        std::env::var(format!("{p}{s}"))
            .ok()
            .filter(|v| !v.is_empty())
    })
}

/// 新、旧名字都设了、值又不一样的：`(新名字, 旧名字)`，按名字排好。只给名字，不给值（值可能是密钥）。
/// 值一样的不算：用哪个都一样，不用提醒。
pub fn conflicts() -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = std::env::vars_os()
        .filter_map(|(k, v)| {
            let k = k.into_string().ok()?;
            let old = format!("{OLD_PREFIX}{}", k.strip_prefix(PREFIX)?);
            let ov = std::env::var_os(&old)?;
            (!v.is_empty() && !ov.is_empty() && ov != v).then_some((k, old))
        })
        .collect();
    out.sort();
    out
}

/// 旧名字设了、新名字没设（或是空的）的，抄一份到新名字：给 clap 的 `env = "OAA_…"` 这种只认一个名字的地方用。
/// 新名字本来就有值的不动，所以抄完以后 [`conflicts`] 照样找得出新旧不一样的。
///
/// # Safety
///
/// 改进程的环境变量，和 [`std::env::set_var`] 一样：调用时不能有别的线程在读写环境变量
/// （在 `main` 一开头、建运行时之前调）。
pub unsafe fn copy_old_names() {
    let olds: Vec<(String, std::ffi::OsString)> = std::env::vars_os()
        .filter_map(|(k, v)| Some((k.into_string().ok()?, v)))
        .filter(|(k, v)| k.starts_with(OLD_PREFIX) && !v.is_empty())
        .collect();
    for (k, v) in olds {
        let new = format!("{PREFIX}{}", &k[OLD_PREFIX.len()..]);
        if std::env::var_os(&new).is_none_or(|x| x.is_empty()) {
            // SAFETY: 调用方保证这时只有一个线程
            unsafe { std::env::set_var(new, v) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // 改进程的环境变量：一个测试里做完，名字带上进程号，不和别的测试撞
    #[test]
    fn new_name_first_old_name_still_works() {
        let s = format!("ENVTEST_{}", std::process::id());
        let (new, old) = (format!("OAA_{s}"), format!("OAD_{s}"));
        // SAFETY: 名字是这个测试独有的，别的线程不读它们
        unsafe {
            std::env::remove_var(&new);
            std::env::remove_var(&old);
        }
        assert_eq!(var(&s), None);

        // 只有旧名字：照常用
        unsafe { std::env::set_var(&old, "old") };
        assert_eq!(var(&s).as_deref(), Some("old"));
        assert_eq!(var(&new).as_deref(), Some("old"));
        assert!(conflicts().iter().all(|(n, _)| *n != new));

        // 两个都设、值不一样：用新的，conflicts 里有这一对（只有名字）
        unsafe { std::env::set_var(&new, "new") };
        assert_eq!(var(&s).as_deref(), Some("new"));
        assert!(conflicts().contains(&(new.clone(), old.clone())));

        // 值一样：不算冲突
        unsafe { std::env::set_var(&old, "new") };
        assert!(conflicts().iter().all(|(n, _)| *n != new));

        // 新名字是空的：算没设，用旧的
        unsafe {
            std::env::set_var(&new, "");
            std::env::set_var(&old, "old");
        }
        assert_eq!(var(&s).as_deref(), Some("old"));
        // copy_old_names 改所有 OAD_ 开头的变量，不在这里跑（会碰到别的测试）：
        // 命令行程序的测试（crates/oad-bin/tests/env_compat.rs）用子进程测它

        unsafe {
            std::env::remove_var(&new);
            std::env::remove_var(&old);
        }
        assert_eq!(suffix("OAA_PORT"), "PORT");
        assert_eq!(suffix(&format!("{OLD_PREFIX}PORT")), "PORT");
        assert_eq!(suffix("PORT"), "PORT");
    }
}
