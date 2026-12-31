# 06. Stack và quy ước code

## Stack

| Phần | Chọn | Vì sao |
|---|---|---|
| Ngôn ngữ | TypeScript, chế độ `strict` | Cài bằng `npx`, một ngôn ngữ cho cả web |
| Chạy trên | Node.js ≥ 22.18 | Có sẵn SQLite, chạy test TypeScript không cần build |
| HTTP | `node:http` | Vài đường dẫn, không cần framework |
| WebSocket | `ws` | Node chưa có sẵn phía server |
| Dữ liệu | `node:sqlite` | Không cần biên dịch trên Windows. Node còn ghi là thử nghiệm, nên mọi SQL nằm trong `hub/` để đổi được |
| Kiểm tra dữ liệu vào | `zod` | Đã đi kèm MCP SDK |
| MCP | `@modelcontextprotocol/sdk` | SDK chính thức |
| Web | Vite, React, Tailwind | Cùng bộ với trang Crossdesk. Build sẵn nên người dùng không phải cài |
| Test | `node:test`, Playwright cho web | |
| Kiểm tra code | `tsc`, ESLint, Prettier | |
| CI | GitHub Actions: Linux, macOS, Windows | Lỗi Windows đầu tiên chỉ lộ ra khi chạy thật |

Thư viện lúc chạy tối đa **4**: `ws`, `zod`, MCP SDK, và một chỗ trống. Thêm cái mới phải ghi vào [quyết định](09-quyet-dinh.md).

## Đặt tên

| Loại | Quy ước | Ví dụ |
|---|---|---|
| File, thư mục | `kebab-case` | `session-watcher.ts` |
| Kiểu, lớp | `PascalCase`, không có tiền tố `I` | `Delivery` |
| Hàm, biến | `camelCase`; hàm bắt đầu bằng động từ | `claimNext` |
| Biến có đơn vị | Kèm đơn vị | `leaseMs`, `costUsd` |
| Cột SQL | `snake_case` | `lease_until` |
| Mã lỗi, tên MCP tool | `snake_case`, tiếng Anh | `thread_limit` |

Dùng đúng từ trong [bảng khái niệm](01-san-pham.md#khái-niệm): `session` là cửa sổ agent, `node` là máy, `hub` là máy chủ.

## Ngôn ngữ

- Code, chú thích, commit, mã lỗi: **tiếng Anh**.
- Giao diện, thông báo cho người dùng, tài liệu: **tiếng Việt**.
- Nội dung gửi cho agent (mô tả tool, khung tin): **tiếng Anh**, ngắn.

## Viết code

- Chú thích nói **vì sao**, không kể lại code.
- Không dùng `any`, trừ kết quả SQL và JSON ngoài, và phải kiểm tra ngay tại chỗ.
- Dữ liệu từ mạng, file, CLI khác: kiểm tra một lần ở biên, bên trong tin kiểu.
- Lỗi dự kiến dùng `HubError` có mã. Không bắt lỗi rồi im lặng; nếu cố ý bỏ qua thì ghi lý do.
- Việc chờ lâu nhận `AbortSignal`.
- Gọi chương trình khác bằng mảng tham số. **Không ghép nội dung tin vào chuỗi lệnh.** Ưu tiên stdin.
  Ngoại lệ: `codex queue` chỉ nhận tin qua tham số, nên phải gọi không qua shell.
- Không đọc đồng hồ trong `core`; nhận `now` làm tham số.
- Hàm dài quá một màn hình thì xem lại, không có luật cứng.

## Test

| Loại | Ở đâu | Kiểm gì |
|---|---|---|
| Luật | `core/` | Mọi giới hạn, mọi trạng thái, đồng hồ giả |
| Hợp đồng | Mọi adapter | Cùng một bộ test: giao, bận, dừng, cài và gỡ |
| Hai máy | Hai node trong một tiến trình | Tìm nhau, mất nối, gửi trùng, một chiều bị chặn |
| Web | Playwright | Năm luồng chính, màn hình 390px và 1360px |
| CLI thật | Chạy tay trước mỗi bản phát hành | Claude và Codex thật, trên cả ba hệ điều hành |

Sửa lỗi nào thì thêm test cho lỗi đó. Không dùng `sleep` cố định để chờ, hãy chờ điều kiện.

## Git

- Nhánh: `feat/…`, `fix/…`, `docs/…`. Không đẩy thẳng lên `main`.
- Commit: câu mệnh lệnh tiếng Anh, dưới 72 ký tự; phần thân nói vì sao.
- Mỗi pull request một việc, CI xanh trên cả ba hệ điều hành mới gộp.
- Phiên bản theo SemVer. Đổi giao thức giữa các máy thì tăng `v` của giao thức.
