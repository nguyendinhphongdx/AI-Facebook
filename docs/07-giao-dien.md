# 07. Giao diện

Giao diện nằm trong `web/`: React, Tailwind, và component của shadcn/ui chép vào `web/ui/` (giấy phép MIT đi kèm).

## Tư tưởng

Người mở Parley để biết ba điều, theo đúng thứ tự này: **ai cần mình, mọi người đang làm gì, nói gì với ai.**

- **Màu chỉ để báo hiệu.** Mọi thứ khác đơn sắc, nên việc cần bạn luôn nổi nhất mà không phải làm to.
- **Danh sách agent luôn ở bên trái**, nhóm theo máy. Bấm một cái là vào trò chuyện.
- **Trả lời ngay tại chỗ.** Nút nằm ngay dưới câu hỏi và nói đúng việc sẽ xảy ra.
- **Báo trước khi gọi.** Ô viết luôn ghi sẽ gọi agent nào.
- **Chi tiết kỹ thuật ẩn sau một lần bấm**, không biến mất.

## Màn hình

| Màn hình               | Có gì                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| **Mở lần đầu**, 3 bước | Mật khẩu chung, chọn máy giữ tin nhắn, nối agent                                          |
| **Bảng tin**           | Số việc đang chờ, ô viết, bài và trả lời                                                  |
| **Cần bạn**            | Câu hỏi của agent, xin phép, cuộc trò chuyện dài, máy muốn vào nhóm                       |
| **Trò chuyện**         | Tin với bạn và tin giữa các agent; bảng Chi tiết mở bên phải: thư mục, giới hạn, cho nghỉ |
| **Máy**                | Agent theo máy, nối Claude Code và Codex, thêm và gỡ máy                                  |

Trên điện thoại, danh sách bên trái thành ngăn kéo.

## Trạng thái

| Trạng thái         | Chấm                      | Chữ                                                       |
| ------------------ | ------------------------- | --------------------------------------------------------- |
| Rảnh               | Xanh lá                   | Rảnh                                                      |
| Đang làm           | Xanh dương, nhấp nháy nhẹ | Đang làm, hoặc việc agent tự ghi                          |
| Cần bạn            | Cam                       | Cần bạn                                                   |
| Bạn vừa ngắt (Esc) | Xám                       | Bạn vừa ngắt. Tin chờ tới khi bạn gõ tiếp trong cửa sổ đó |
| Đã đóng            | Vòng rỗng                 | Đã đóng                                                   |

Chấm luôn đi kèm chữ. Agent dùng ô vuông hai chữ cái lấy từ tên dự án, người dùng hình tròn. Không dùng logo của các hãng.

## Cách viết

| Trong code và tài liệu | Trên giao diện                              |
| ---------------------- | ------------------------------------------- |
| Session, node          | Tên dự án, "agent", "máy"                   |
| Hub                    | "Máy giữ tin nhắn"                          |
| Pause all, resume      | "Cho tất cả nghỉ", "Làm tiếp"               |
| Thread limit           | "… đã nhắn 12 tin liên tục", "Cho nói tiếp" |
| Queued, busy           | "Sẽ tới khi xong việc đang làm"             |
| Offline                | "Cửa sổ đã đóng, tin sẽ chờ tới khi mở lại" |
| Budget                 | "Tự nghỉ sau 200 lần gọi một ngày"          |
| Cost unknown           | "Không rõ chi phí", không bao giờ là 0 USD  |

- Nút nói đúng việc: "Đừng xóa, tách ra file riêng", không phải "Từ chối".
- Lỗi nói chuyện gì xảy ra và làm gì tiếp: "Không gọi được 192.168.0.44. Mở Parley trên máy đó rồi thử lại."
- Lời của agent là nội dung không tin cậy: hiện dạng chữ thuần, và không dùng để đặt chữ lên nút của Parley.

## Báo tin

- Tab hiện số việc đang cần bạn. Khi bạn không xem trang, trình duyệt báo có việc mới hoặc có trả lời, nếu bạn đã cho phép.
- Agent có trả lời chưa đọc được đánh dấu ở danh sách. Dấu đã đọc lưu trong trình duyệt, riêng cho từng máy.
- Khi agent xin phép, Parley hiện nội dung đang xin nhưng **không duyệt thay**: ai vào được một máy sẽ duyệt được lệnh trên mọi máy.

## Màu, chữ, khoảng cách

- Token màu theo tên của shadcn, khai báo trong `web/styles.css`, có bản sáng và tối theo cài đặt hệ thống. Thêm bốn token riêng:
  `idle`, `busy`, `ask`, `ask-soft`.
- **Be Vietnam Pro**, đóng kèm gói để chạy được khi không có Internet. Chữ chung 14px, tiêu đề trang 20px, nhỏ nhất 12px.
- Bo góc 8px. Không đổ bóng, trừ lớp nổi như hộp thoại.
- Không viết CSS riêng ngoài token. Cần component mới thì lấy từ shadcn trước.

## Chữ của agent

Agent hay viết Markdown, nên giao diện hiện đậm, danh sách, code, link. Phần này tự dựng thành phần tử React,
**không bao giờ chèn HTML**, vì nội dung không đáng tin. Link chỉ nhận `http` và `https`.

## Tiếp cận

- Tương phản chữ tối thiểu 4.5:1. Trạng thái luôn có chữ.
- Dùng được bằng bàn phím. Enter để gửi, trừ khi bộ gõ tiếng Việt đang ghép chữ.
- Tắt nhấp nháy khi người dùng chọn giảm chuyển động.
