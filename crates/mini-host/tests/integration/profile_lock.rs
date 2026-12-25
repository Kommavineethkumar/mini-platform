use mini_host::HostBuilder;

#[tokio::test]
async fn one_host_owns_a_profile_through_shutdown() {
    let profile = tempfile::tempdir().unwrap();
    let builder = || HostBuilder::new(profile.path()).memory_keystore().port(0);

    let host = builder().build().unwrap();
    let error = builder().build().err().expect("a second builder must not open the profile");
    assert!(error.to_string().contains("already in use"));

    let running = host.serve().await.unwrap();
    let runtime = profile.path().join("runtime.json");
    let original = std::fs::read(&runtime).unwrap();
    assert!(builder().build().is_err());
    assert_eq!(std::fs::read(&runtime).unwrap(), original);

    running.stop().await.unwrap();
    assert!(!runtime.exists());
    let restarted = builder().build().unwrap().serve().await.unwrap();
    restarted.stop().await.unwrap();
}

/// The window keeps things on its own address, so a profile that started beside another Mini comes back on the same port
/// when it starts alone, and goes back to it after a start where the port was taken.
#[tokio::test]
async fn a_profile_comes_back_on_the_port_it_first_had() {
    let profile = tempfile::tempdir().unwrap();
    let start = || async { HostBuilder::new(profile.path()).memory_keystore().build().unwrap().serve().await.unwrap() };

    // Another Mini has the default port, so this profile's first start is on a later one.
    let other = std::net::TcpListener::bind(("127.0.0.1", mini_host::DEFAULT_PORT));
    let first = start().await;
    let home = first.addr.port();
    assert_ne!(home, mini_host::DEFAULT_PORT);
    first.stop().await.unwrap();

    drop(other);
    let alone = start().await;
    assert_eq!(alone.addr.port(), home);
    alone.stop().await.unwrap();

    let taken = std::net::TcpListener::bind(("127.0.0.1", home)).unwrap();
    let away = start().await;
    assert_ne!(away.addr.port(), home);
    away.stop().await.unwrap();
    drop(taken);

    let back = start().await;
    assert_eq!(back.addr.port(), home);
    back.stop().await.unwrap();
}

#[tokio::test]
async fn a_chosen_port_is_used_and_not_remembered() {
    let profile = tempfile::tempdir().unwrap();
    std::fs::write(profile.path().join("port"), "7429").unwrap();
    let running = HostBuilder::new(profile.path()).memory_keystore().port(0).build().unwrap().serve().await.unwrap();
    assert_ne!(running.addr.port(), 7429);
    running.stop().await.unwrap();
    assert_eq!(std::fs::read_to_string(profile.path().join("port")).unwrap(), "7429");
}
