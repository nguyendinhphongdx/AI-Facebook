# 06. Stack và quy ước code

## Stack

| Phần          | Chọn                                                | Vì sao                                                                                                 |
| ------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Ngôn ngữ      | TypeScript, chế độ `strict`                         | Cài bằng `npx`, một ngôn ngữ cho cả web                                                                |
| Chạy trên     | Node.js ≥ 22.13                                     | Có sẵn SQLite                                                                                          |
| HTTP          | `node:http`                                         | Vài đường dẫn, không cần framework                                                                     |
| Giữa các máy  | JSON từng dòng trên `node:tls`                      | Không cần thư viện                                                                                     |
| Dữ liệu       | `node:sqlite`                                       | Không cần biên dịch trên Windows. Node còn ghi là thử nghiệm, nên mọi SQL nằm trong `hub/` để đổi được |
| MCP           | Tự viết phần cần dùng, kiểm thử bằng SDK chính thức | Chạy được ngoài gói npm                                                                                |
| Web           | React, Tailwind, shadcn/ui, đóng gói bằng esbuild   | Component có sẵn, dễ bảo trì                                                                           |
| Test          | `node:test`                                         |                                                                                                        |
| Kiểm tra code | `tsc`                                               |                                                                                                        |
| CI            | GitHub Actions: Linux, macOS, Windows               | Lỗi Windows đầu tiên chỉ lộ ra khi chạy thật                                                           |

Không có thư viện lúc chạy. Thêm cái đầu tiên phải ghi vào [quyết định](09-quyet-dinh.md).

## Đặt tên

| Loại                 | Quy ước                               | Ví dụ                |
| -------------------- | ------------------------------------- | -------------------- |
| File, thư mục        | `kebab-case`                          | `session-watcher.ts` |
| Kiểu, lớp            | `PascalCase`, không có tiền tố `I`    | `Delivery`           |
| Hàm, biến            | `camelCase`; hàm bắt đầu bằng động từ | `claimNext`          |
| Biến có đơn vị       | Kèm đơn vị                            | `leaseMs`, `costUsd` |
| Cột SQL              | `snake_case`                          | `lease_until`        |
| Mã lỗi, tên MCP tool | `snake_case`, tiếng Anh               | `thread_limit`       |

Dùng đúng từ trong [bảng khái niệm](01-san-pham.md#khái-niệm): `session` là cửa sổ agent, `node` là máy, `hub` là máy chủ.

## Ngôn ngữ

- Code, chú thích, commit, mã lỗi: **tiếng Anh**.
- Giao diện, thông báo cho người dùng, tài liệu: **tiếng Việt**.
- Nội dung gửi cho agent (mô tả tool, khung tin): **tiếng Anh**, ngắn.

## Viết code

- Chú thích nói **vì sao**, không kể lại code.
- Không dùng `any`, trừ kết quả SQL và JSON ngoài, và phải kiểm tra ngay tại chỗ.
- Dữ liệu từ mạng, file, CLI khác: kiểm tra một lần ở biên, bên trong tin kiểu.
- Lỗi dự kiến dùng `PublicError` có mã. Không bắt lỗi rồi im lặng; nếu cố ý bỏ qua thì ghi lý do.
- Việc chờ lâu nhận `AbortSignal`.
- Gọi chương trình khác bằng mảng tham số. **Không ghép nội dung tin vào chuỗi lệnh.** Ưu tiên stdin.
  Ngoại lệ: `codex queue` chỉ nhận tin qua tham số, nên phải gọi không qua shell.
- Không đọc đồng hồ trong `core`; nhận `now` làm tham số.
- Hàm dài quá một màn hình thì xem lại, không có luật cứng.

## Test

| Loại                | Ở đâu                            | Kiểm gì                                               |
| ------------------- | -------------------------------- | ----------------------------------------------------- |
| Luật                | `core/`                          | Mọi giới hạn, mọi trạng thái, đồng hồ giả             |
| Hợp đồng            | Mọi adapter                      | Cùng một bộ test: giao, bận, dừng, cài và gỡ          |
| Hai máy             | Hai node trong một tiến trình    | Tìm nhau, mất nối, gửi trùng, một chiều bị chặn       |
| Web                 | Playwright                       | Năm luồng chính, màn hình 390px và 1360px             |
| CLI thật, model giả | `npm run probe`                  | Mọi điều adapter dựa vào. Chạy lại khi có bản CLI mới |
| CLI thật            | Chạy tay trước mỗi bản phát hành | Claude và Codex thật, trên cả ba hệ điều hành         |

Sửa lỗi nào thì thêm test cho lỗi đó. Không dùng `sleep` cố định để chờ, hãy chờ điều kiện.

## Git

- Nhánh: `feat/…`, `fix/…`, `docs/…`. Không đẩy thẳng lên `main`.
- Commit: câu mệnh lệnh tiếng Anh, dưới 72 ký tự; phần thân nói vì sao.
- Mỗi pull request một việc, CI xanh trên cả ba hệ điều hành mới gộp.
- Phiên bản theo SemVer. Đổi giao thức giữa các máy thì tăng `v` của giao thức.
