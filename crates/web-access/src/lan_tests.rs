use super::*;

#[test]
fn only_addresses_other_devices_could_use_home_ranges_first() {
    let found = [
        [127, 0, 0, 1],
        [172, 20, 1, 1],
        [100, 64, 0, 5],
        [169, 254, 3, 3],
        [10, 0, 0, 4],
        [0, 0, 0, 0],
        [192, 168, 1, 9],
        [192, 168, 1, 9],
        [172, 32, 0, 1],
    ];
    let expected = [
        [192, 168, 1, 9],
        [10, 0, 0, 4],
        [172, 20, 1, 1],
        [100, 64, 0, 5],
        [172, 32, 0, 1],
    ];
    assert_eq!(
        usable(found.into_iter().map(Ipv4Addr::from)),
        expected.map(Ipv4Addr::from)
    );
}
