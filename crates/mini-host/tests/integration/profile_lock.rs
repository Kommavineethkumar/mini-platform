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
