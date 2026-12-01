bump: patch
section: 調整

- 更新相依的加密套件（curve25519-dalek 5.1.0），修掉新公告的弱點（RUSTSEC-2026-0620）。oMarker 的建置沒有啟用受影響的運算方式，實際上不受影響；更新是為了不帶著有公告的版本。
