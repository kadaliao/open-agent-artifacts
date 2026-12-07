//! 请求方的 IP（审计、登录限流、请求限流用）。
//!
//! - 默认就是 TCP 对端的地址（`ConnectInfo`）。`X-Forwarded-For` 谁都能伪造，默认一律不看。
//! - 配了 `OAD_TRUSTED_PROXIES`（逗号分隔的 IP 或 CIDR，如 `127.0.0.1,10.0.0.0/8,::1`）时：对端在里面，才看
//!   `X-Forwarded-For`，从右往左跳过信得过的代理，取第一个不在里面的地址。整串都是信得过的代理时取最左边的。
//!   右边那几项是信得过的代理自己加的，可靠；再往左是客户端自己带来的，可能是假的，用不到。
//! - 信得过的代理加的那一项读不出 IP（格式坏了）：停在当前这一跳（代理的地址），不往左猜。
//! - IPv4 映射的 IPv6（`::ffff:1.2.3.4`）按 IPv4 算。
use axum::http::HeaderMap;
use ipnet::IpNet;
use std::net::{IpAddr, SocketAddr};

/// 信得过的反向代理（`OAD_TRUSTED_PROXIES`）。空 = 谁都不信，只用对端地址。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TrustedProxies(Vec<IpNet>);

impl TrustedProxies {
    /// 解析 `OAD_TRUSTED_PROXIES`：逗号分隔，每项是 IP 或 CIDR。空串 = 谁都不信。
    pub fn parse(s: &str) -> Result<TrustedProxies, String> {
        let mut nets = Vec::new();
        for part in s.split(',').map(str::trim).filter(|x| !x.is_empty()) {
            let net = if part.contains('/') {
                part.parse::<IpNet>().ok().map(|n| match n.addr() {
                    // ::ffff:10.0.0.0/104 这种写法按 IPv4 存，和对端地址的写法一致
                    IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
                        Some(v4) if n.prefix_len() >= 96 => {
                            IpNet::new(IpAddr::V4(v4), n.prefix_len() - 96).unwrap_or(n)
                        }
                        _ => n,
                    },
                    IpAddr::V4(_) => n,
                })
            } else {
                part.parse::<IpAddr>()
                    .ok()
                    .map(|ip| IpNet::from(ip.to_canonical()))
            };
            match net {
                Some(n) => nets.push(n.trunc()),
                None => {
                    return Err(format!(
                        "OAD_TRUSTED_PROXIES 里的 “{part}” 不是 IP 地址或 CIDR（如 10.0.0.0/8）"
                    ));
                }
            }
        }
        Ok(TrustedProxies(nets))
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// 这个地址是不是信得过的代理。
    pub fn contains(&self, ip: IpAddr) -> bool {
        let ip = ip.to_canonical();
        self.0.iter().any(|n| n.contains(&ip))
    }

    /// 请求方的地址：对端不是信得过的代理就是对端；是的话按 `X-Forwarded-For` 从右往左找。
    pub fn client_ip(&self, peer: IpAddr, headers: &HeaderMap) -> IpAddr {
        let mut cur = peer.to_canonical();
        if !self.contains(cur) {
            return cur;
        }
        // 几个 X-Forwarded-For 头按出现的顺序连起来，和一个头里逗号分隔的一样
        let mut hops: Vec<&str> = Vec::new();
        for v in headers.get_all("x-forwarded-for") {
            let Ok(s) = v.to_str() else {
                // 不是 ASCII：整个头不可信，停在对端
                return cur;
            };
            hops.extend(s.split(','));
        }
        for h in hops.iter().rev() {
            let Some(ip) = parse_hop(h) else {
                return cur;
            };
            cur = ip;
            if !self.contains(cur) {
                return cur;
            }
        }
        cur
    }
}

/// 算好的请求方地址，放在请求的 extensions 里（[`resolve`] 中间件放的）。
#[derive(Clone, Copy, Debug)]
pub struct ClientIp(pub IpAddr);

/// 对端不是信得过的代理时客户端带来的 `X-Forwarded-Host`：只给 Origin 检查用（见 guard）。
#[derive(Clone, Debug)]
pub(crate) struct UntrustedForwardedHost(pub axum::http::HeaderValue);

/// 最外层的中间件：按 `OAD_TRUSTED_PROXIES` 算出请求方的地址，放进 extensions（没有对端地址时不放）。
/// 对端不是信得过的代理（或者不知道对端）时拿掉 `X-Forwarded-Host`、`X-Forwarded-Proto`（M5 安全修复）：谁都能伪造，
/// 拼对外地址（导出的绝对链接、OIDC 回调、作品内容地址）时不能信。Origin 检查照旧比 `X-Forwarded-Host`
/// （浏览器加不了这个头，只会多放行同源的请求，不会让别的网站多拿到什么），放进 extensions 给它用。
pub(crate) async fn resolve(
    axum::extract::State(s): axum::extract::State<crate::AppState>,
    mut req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let peer = req
        .extensions()
        .get::<axum::extract::ConnectInfo<SocketAddr>>()
        .map(|c| c.0.ip());
    if let Some(peer) = peer {
        let ip = s.config.trusted_proxies.client_ip(peer, req.headers());
        req.extensions_mut().insert(ClientIp(ip));
    }
    if !peer.is_some_and(|p| s.config.trusted_proxies.contains(p)) {
        let h = req.headers_mut();
        let host = h.remove("x-forwarded-host");
        h.remove("x-forwarded-proto");
        if let Some(v) = host {
            req.extensions_mut().insert(UntrustedForwardedHost(v));
        }
    }
    next.run(req).await
}

/// 请求方的地址（[`resolve`] 算好的）；没有就是空串。
pub(crate) fn of(ext: &axum::http::Extensions) -> String {
    ext.get::<ClientIp>()
        .map(|c| c.0.to_string())
        .unwrap_or_default()
}

/// `X-Forwarded-For` 里的一项：`1.2.3.4`、`1.2.3.4:5678`、`2001:db8::1`、`[2001:db8::1]:443`，可以带引号。
fn parse_hop(s: &str) -> Option<IpAddr> {
    let s = s.trim().trim_matches('"').trim();
    if let Ok(ip) = s.parse::<IpAddr>() {
        return Some(ip.to_canonical());
    }
    if let Ok(sa) = s.parse::<SocketAddr>() {
        return Some(sa.ip().to_canonical());
    }
    // [v6] 不带端口
    s.strip_prefix('[')
        .and_then(|x| x.strip_suffix(']'))
        .and_then(|x| x.parse::<IpAddr>().ok())
        .map(|ip| ip.to_canonical())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn h(xff: &[&str]) -> HeaderMap {
        let mut m = HeaderMap::new();
        for v in xff {
            m.append("x-forwarded-for", HeaderValue::from_str(v).unwrap());
        }
        m
    }

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn default_trusts_nobody() {
        let t = TrustedProxies::parse("").unwrap();
        assert!(t.is_empty());
        // 伪造的 X-Forwarded-For 不理
        let got = t.client_ip(ip("203.0.113.9"), &h(&["1.1.1.1"]));
        assert_eq!(got, ip("203.0.113.9"));
        let got = t.client_ip(ip("127.0.0.1"), &h(&["1.1.1.1"]));
        assert_eq!(got, ip("127.0.0.1"));
    }

    #[test]
    fn parse_list() {
        let t = TrustedProxies::parse(" 127.0.0.1 , 10.0.0.0/8,::1,fd00::/8 ,").unwrap();
        assert!(t.contains(ip("127.0.0.1")));
        assert!(!t.contains(ip("127.0.0.2")));
        assert!(t.contains(ip("10.200.3.4")));
        assert!(t.contains(ip("::1")));
        assert!(t.contains(ip("fd12:3456::1")));
        assert!(!t.contains(ip("2001:db8::1")));
        // IPv4 映射的 IPv6 按 IPv4 算
        assert!(t.contains(ip("::ffff:10.1.2.3")));
        // 主机位不是 0 的 CIDR 也认
        assert!(
            TrustedProxies::parse("10.1.2.3/8")
                .unwrap()
                .contains(ip("10.9.9.9"))
        );
        assert!(
            TrustedProxies::parse("::ffff:10.0.0.0/104")
                .unwrap()
                .contains(ip("10.3.3.3"))
        );
        for bad in ["10.0.0.0/33", "abc", "10.0.0.0/8/1", "1.2.3", "*"] {
            assert!(TrustedProxies::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn spoofed_header_from_untrusted_peer() {
        let t = TrustedProxies::parse("10.0.0.0/8").unwrap();
        // 对端不是代理：客户端自己写的 X-Forwarded-For 不理
        let got = t.client_ip(ip("198.51.100.7"), &h(&["10.0.0.1, 1.2.3.4"]));
        assert_eq!(got, ip("198.51.100.7"));
    }

    #[test]
    fn single_proxy() {
        let t = TrustedProxies::parse("127.0.0.1").unwrap();
        let got = t.client_ip(ip("127.0.0.1"), &h(&["203.0.113.5"]));
        assert_eq!(got, ip("203.0.113.5"));
        // 客户端在前面塞了一个假的：代理追加的是真的（最右边），取它
        let got = t.client_ip(ip("127.0.0.1"), &h(&["6.6.6.6, 203.0.113.5"]));
        assert_eq!(got, ip("203.0.113.5"));
        // 没有头：就是代理自己
        let got = t.client_ip(ip("127.0.0.1"), &HeaderMap::new());
        assert_eq!(got, ip("127.0.0.1"));
    }

    #[test]
    fn multi_level_proxies() {
        let t = TrustedProxies::parse("10.0.0.0/8, 192.168.1.1").unwrap();
        // 客户端 → CDN 10.1.1.1 → 内网 LB 192.168.1.1 → 本服务
        let got = t.client_ip(ip("192.168.1.1"), &h(&["1.1.1.1, 203.0.113.77, 10.1.1.1"]));
        assert_eq!(got, ip("203.0.113.77"));
        // 分成几个头写也一样
        let got = t.client_ip(
            ip("192.168.1.1"),
            &h(&["1.1.1.1", "203.0.113.77, 10.1.1.1"]),
        );
        assert_eq!(got, ip("203.0.113.77"));
        // 全是信得过的代理：取最左边的
        let got = t.client_ip(ip("192.168.1.1"), &h(&["10.9.9.9, 10.1.1.1"]));
        assert_eq!(got, ip("10.9.9.9"));
        // 中间一项坏了：停在它右边那个代理，不往左猜（左边是客户端能写的）
        let got = t.client_ip(ip("192.168.1.1"), &h(&["1.1.1.1, unknown, 10.1.1.1"]));
        assert_eq!(got, ip("10.1.1.1"));
    }

    #[test]
    fn ipv6() {
        let t = TrustedProxies::parse("::1, fd00::/8").unwrap();
        let got = t.client_ip(ip("::1"), &h(&["2001:db8::42"]));
        assert_eq!(got, ip("2001:db8::42"));
        let got = t.client_ip(ip("::1"), &h(&["[2001:db8::42]:51234, fd00::7"]));
        assert_eq!(got, ip("2001:db8::42"));
        let got = t.client_ip(ip("::1"), &h(&["\"[2001:db8::43]\""]));
        assert_eq!(got, ip("2001:db8::43"));
        // 带端口的 IPv4、IPv4 映射的 IPv6 对端
        let t = TrustedProxies::parse("127.0.0.1").unwrap();
        let got = t.client_ip(ip("::ffff:127.0.0.1"), &h(&["203.0.113.5:4433"]));
        assert_eq!(got, ip("203.0.113.5"));
        // 对端是 IPv6、不在名单里
        let got = t.client_ip(ip("2001:db8::99"), &h(&["203.0.113.5"]));
        assert_eq!(got, ip("2001:db8::99"));
    }
}
