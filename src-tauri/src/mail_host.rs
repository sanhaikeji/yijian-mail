use std::net::{IpAddr, ToSocketAddrs};

const ALLOWED_PORTS: [u16; 5] = [993, 143, 465, 587, 2525];

pub fn validate_mail_port(port: u16) -> Result<(), String> {
    if ALLOWED_PORTS.contains(&port) {
        Ok(())
    } else {
        Err("不支持的邮件端口".into())
    }
}

pub fn validate_mail_host(host: &str) -> Result<(), String> {
    let h = host.trim().to_lowercase();
    if h.is_empty() || h.len() > 253 {
        return Err("无效的服务器地址".into());
    }
    if h == "localhost"
        || h.contains("metadata.google")
        || h.ends_with(".local")
        || h.ends_with(".internal")
    {
        return Err("不允许使用该服务器地址".into());
    }
    if let Ok(ip) = h.parse::<IpAddr>() {
        if is_blocked_ip(ip) {
            return Err("不允许连接内网或本地地址".into());
        }
        return Ok(());
    }
    let addrs: Vec<_> = (h.as_str(), 0u16)
        .to_socket_addrs()
        .map_err(|_| "无法解析邮件服务器".to_string())?
        .collect();
    if addrs.is_empty() {
        return Err("无法解析邮件服务器".into());
    }
    for addr in addrs {
        if is_blocked_ip(addr.ip()) {
            return Err("邮件服务器解析到了不允许的地址".into());
        }
    }
    Ok(())
}

fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => v.is_loopback() || v.is_private() || v.is_link_local() || v.octets()[0] == 0,
        IpAddr::V6(v) => v.is_loopback() || v.is_unique_local(),
    }
}