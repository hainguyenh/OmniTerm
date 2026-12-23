//! The host's addresses on its local networks.

use std::net::Ipv4Addr;

use sysinfo::Networks;

/// IPv4 addresses other devices might reach this computer on, the usual home
/// and office ranges first. The server listens on IPv4 only.
pub(crate) fn addresses() -> Vec<Ipv4Addr> {
    let networks = Networks::new_with_refreshed_list();
    let found = networks
        .values()
        .flat_map(|data| data.ip_networks())
        .filter_map(|network| match network.addr {
            std::net::IpAddr::V4(address) => Some(address),
            std::net::IpAddr::V6(_) => None,
        });
    usable(found)
}

pub(crate) fn usable(found: impl Iterator<Item = Ipv4Addr>) -> Vec<Ipv4Addr> {
    let rank = |a: &Ipv4Addr| match a.octets() {
        [192, 168, ..] => 0,
        [10, ..] => 1,
        [172, 16..=31, ..] => 2,
        _ => 3,
    };
    let mut addresses: Vec<Ipv4Addr> = found
        .filter(|a| !(a.is_loopback() || a.is_link_local() || a.is_unspecified()))
        .collect();
    addresses.sort_by_key(|a| (rank(a), *a));
    addresses.dedup();
    addresses
}

#[cfg(test)]
#[path = "lan_tests.rs"]
mod lan_tests;
