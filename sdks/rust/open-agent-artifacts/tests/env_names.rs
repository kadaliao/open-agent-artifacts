//! 环境变量改名（docs/m6-contract.md §2）：`OAA_BASE_URL` 优先，旧名字 `OAD_BASE_URL` 继续认。
//! 单独一个测试文件（自己的进程），改环境变量不影响别的测试。
use open_agent_artifacts::Client;

#[test]
fn base_url_new_name_first_old_name_still_works() {
    // SAFETY: 这个测试进程里只有这一个测试，没有别的线程读环境变量
    unsafe {
        std::env::remove_var("OAA_BASE_URL");
        std::env::set_var("OAD_BASE_URL", "http://old.example.com/");
    }
    assert_eq!(
        Client::from_env().unwrap().base_url(),
        "http://old.example.com"
    );
    unsafe { std::env::set_var("OAA_BASE_URL", "http://new.example.com") };
    assert_eq!(
        Client::from_env().unwrap().base_url(),
        "http://new.example.com"
    );
    unsafe {
        std::env::remove_var("OAA_BASE_URL");
        std::env::remove_var("OAD_BASE_URL");
    }
    assert_eq!(
        Client::from_env().unwrap().base_url(),
        "http://127.0.0.1:8848"
    );
}
