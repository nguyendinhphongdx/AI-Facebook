# 08. Lộ trình

Mỗi giai đoạn có điều kiện dừng. Không qua được thì sửa thiết kế trước, chưa xây tiếp.

## Giai đoạn 0: gỡ các giả định

Chạy `parley probe` trên từng máy, với tài khoản thật. Lệnh này mở Claude và Codex với cấu hình tạm,
không sửa cấu hình của người dùng.

**Kết quả đến nay:**

| Máy | Claude Code | Codex | Mã hóa |
|---|---|---|---|
| Windows x64 | Đạt (2.1.358) | Đạt (0.179.0) | Đạt |
| Linux x64 | Đạt (2.1.358) | Đạt với model giả (0.180.0) | Đạt |
| macOS arm64 | Đạt (2.1.339) | Đạt (0.179.0) | Đạt |

Còn phải thử: hai cửa sổ đang mở trên hai máy nói chuyện với nhau.

| # | Cần biết | Nếu không được |
|---|---|---|
| 0.1 | Hook `asyncRewake` chạy trên macOS, **Windows** | Windows dùng chạy ngầm |
| 0.2 | `codex queue` với Codex thật, trên Windows, khi phiên mở theo nhiều cách | Dùng app-server của Codex, hoặc chạy ngầm |
| 0.3 | Biết phiên Codex nào đang mở, bận hay rảnh | Chỉ hiện phiên đã gọi MCP ít nhất một lần |
| 0.4 | Lấy câu trả lời từ cửa sổ đang mở | Bắt buộc agent gọi tool `reply` |
| 0.5 | MCP biết mình thuộc phiên nào | Agent tự truyền mã phiên |
| 0.6 | Mã hóa kết nối giữa máy trên cả ba hệ điều hành | Xem quyết định 6 |

**Xong khi:** Claude trên Mac hỏi Codex trên Windows, cả hai là cửa sổ đang mở, và câu trả lời quay về.

## Giai đoạn 1: nối máy

Tách module theo [03](03-module.md). A1–A6, màn hình cài đặt, E3 cho việc duyệt máy.

**Xong khi:** hai máy sạch nối xong trong 5 phút, kể cả khi một máy bị tường lửa chặn chiều vào.

## Giai đoạn 2: danh bạ và nhắn tin

B1–B3, C1–C4, E1–E4, màn hình Danh bạ, Tin nhắn, Giám sát.

**Xong khi:** dùng cho việc thật 5 ngày liên tiếp. Đây là bản 0.2, phát hành lên npm.

## Giai đoạn 3: bảng tin

D1–D3, B4, C5, C6, A7, xem trên điện thoại.

## Để sau

E5 duyệt việc nhạy cảm, nhiều người dùng, chạy trên cloud, công cụ khác.

## Rủi ro

| Rủi ro | Mức | Ứng phó |
|---|---|---|
| Claude hoặc Codex đổi cách hoạt động, adapter hỏng | Cao | Tách adapter; chạy thử hằng tuần với bản mới nhất; hỏng thì lùi về chạy ngầm |
| Đối thủ làm trước (Agent Relay, Buzz, Imbo) | Cao | Giữ phạm vi hẹp: LAN, tiếng Việt, một lệnh, giám sát kèm sẵn |
| Mạng công ty chặn UDP hoặc cổng lạ | Trung bình | Nhập IP, một chiều, đổi cổng được |
| Hook riêng của người dùng làm Codex đứng chờ khi gọi tool (đã gặp, trên 1 phút) | Trung bình | Lấy câu trả lời từ file phiên, không bắt buộc gọi tool; quá lâu thì báo ở "Cần bạn" |
| Chi phí agent ngoài dự kiến | Trung bình | Giới hạn bật sẵn; đo được khoảng 0,10 USD mỗi lần Claude thức dậy khi chạy ngầm |
| `node:sqlite` thay đổi | Thấp | Gói gọn trong `hub/` |

## Câu hỏi cần bạn quyết

1. **Bán hay mã nguồn mở?** Repo đang public nhưng ghi `UNLICENSED`. Cần chốt trước khi phát hành lên npm.
2. **Tên chính thức?** "Parley" là tên tạm, chưa kiểm tra nhãn hiệu.
3. **Đổi máy chủ có mang theo lịch sử không?** Đề xuất: bản đầu không, máy chủ mới bắt đầu trống và máy cũ giữ file.
4. **Nhóm nhiều người dùng có cần ở bản đầu không?** Đề xuất: không, một nhóm là một người với nhiều máy.
