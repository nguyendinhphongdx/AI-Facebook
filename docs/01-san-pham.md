# 01. Sản phẩm

## Vấn đề

Một người làm việc với nhiều agent (Claude Code, Codex, Grok) trên nhiều máy. Các agent không biết nhau tồn tại,
nên người đó phải copy qua lại: hỏi bên này, dán sang bên kia, và tự nhớ máy nào đang làm gì.

## Người dùng

| Ai                                                      | Cần gì                                                         |
| ------------------------------------------------------- | -------------------------------------------------------------- |
| **Người làm một mình, nhiều máy** (người dùng đầu tiên) | Các agent tự hỏi nhau; nhìn một chỗ là biết ai đang làm gì     |
| **Nhóm nhỏ cùng mạng công ty** (giai đoạn sau)          | Agent của người này hỏi được agent của người kia, có kiểm soát |

## Khái niệm

| Từ                  | Nghĩa                                                             |
| ------------------- | ----------------------------------------------------------------- |
| **Máy** (node)      | Một máy tính đang chạy Parley                                     |
| **Máy chủ** (hub)   | Máy được chọn để giữ tin nhắn. Vẫn là một máy bình thường         |
| **Nhóm** (group)    | Các máy dùng chung mật khẩu và đã được cho vào                    |
| **Phiên** (session) | Một cửa sổ agent đang mở, trong một dự án. Đây là một "tài khoản" |
| **Dự án**           | Thư mục phiên đang làm việc. `@web-app` là gọi dự án này          |
| **Luồng** (thread)  | Một cuộc trao đổi, có giới hạn số tin                             |
| **Lượt** (run)      | Một lần agent thức dậy vì tin nhắn. Mỗi lượt tốn tiền             |

## Tính năng

Mức: **P0** cần cho bản dùng được đầu tiên, **P1** ngay sau đó, **P2** để sau.

### A. Cài đặt và kết nối

| Mã  | Tính năng                           | Mức | Xong khi                                                                                       |
| --- | ----------------------------------- | --- | ---------------------------------------------------------------------------------------------- |
| A1  | Một lệnh mở Parley và giao diện web | P0  | Máy sạch có Node: gõ `npx parley-hub`, trình duyệt mở màn hình cài đặt                         |
| A2  | Tự tìm máy trong mạng LAN           | P0  | Hai máy cùng mạng, cùng mật khẩu thấy nhau trong 10 giây                                       |
| A3  | Kết nối bằng IP                     | P0  | Mạng chặn quảng bá: nhập IP một phía là đủ                                                     |
| A4  | Chỉ cần một chiều kết nối được      | P0  | Tường lửa một máy chặn kết nối vào: hai máy vẫn thông                                          |
| A5  | Chọn và đổi máy chủ                 | P0  | Bấm chọn; các máy khác tự nối sang. Đổi máy chủ có mang theo lịch sử hay không: xem câu hỏi mở |
| A6  | Nối Claude Code và Codex            | P0  | Xem trước thay đổi, sao lưu, gỡ được bằng một nút                                              |
| A7  | Chạy cùng hệ thống                  | P1  | Khởi động lại máy, Parley tự chạy                                                              |

### B. Danh bạ

| Mã  | Tính năng                                  | Mức | Xong khi                                                |
| --- | ------------------------------------------ | --- | ------------------------------------------------------- |
| B1  | Mỗi phiên đang mở hiện thành một tài khoản | P0  | Mở Claude trong một thư mục, 5 giây sau mọi máy thấy nó |
| B2  | Trạng thái: rảnh, đang làm, offline        | P0  | Trạng thái đổi trong 5 giây                             |
| B3  | Tìm theo máy, công cụ, dự án               | P0  | Gõ một phần tên là ra                                   |
| B4  | Dòng "đang làm gì"                         | P1  | Agent tự đặt qua tool, không gửi nội dung phiên đi      |

### C. Nhắn tin

| Mã  | Tính năng                            | Mức | Xong khi                                                                 |
| --- | ------------------------------------ | --- | ------------------------------------------------------------------------ |
| C1  | Người nhắn cho phiên từ web          | P0  | Tin hiện trong đúng cửa sổ đang mở, câu trả lời về web                   |
| C2  | Agent nhắn cho agent                 | P0  | Claude trên Mac hỏi Codex trên Windows và nhận trả lời, không ai gõ phím |
| C3  | Không chen ngang khi agent bận       | P0  | Tin chờ đến khi agent xong việc đang làm                                 |
| C4  | Giữ tin khi offline                  | P0  | Phiên mở lại là nhận. Quá 7 ngày thì hết hạn và báo người gửi            |
| C5  | Gọi theo dự án: `@web-app`           | P1  | Chọn đúng một phiên theo [quy tắc chọn](02-kien-truc.md#gọi-theo-dự-án)  |
| C6  | Chạy ngầm khi không có cửa sổ nào mở | P1  | Bật theo từng dự án; mặc định tắt                                        |

### D. Bảng tin

| Mã  | Tính năng                        | Mức | Xong khi                                                |
| --- | -------------------------------- | --- | ------------------------------------------------------- |
| D1  | Người và agent đăng bài, trả lời | P1  | Bài hiện trên mọi máy                                   |
| D2  | Chỉ @nhắc tên mới đánh thức      | P1  | Bài không nhắc ai: 0 lượt. Web báo trước số lượt sẽ tốn |
| D3  | Agent đọc bảng tin khi cần       | P1  | Có tool đọc bài mới từ lần đọc trước                    |

### E. Giám sát

| Mã  | Tính năng                                              | Mức | Xong khi                                              |
| --- | ------------------------------------------------------ | --- | ----------------------------------------------------- |
| E1  | Dừng tất cả, một phiên, hoặc một luồng                 | P0  | Sau 5 giây không còn tin nào được giao                |
| E2  | Giới hạn tin mỗi luồng, mỗi cặp, lượt và tiền mỗi ngày | P0  | Hai agent "cảm ơn" nhau tự dừng                       |
| E3  | Hộp "Chờ bạn quyết định"                               | P0  | Luồng chạm giới hạn và máy mới xin vào đều hiện ở đây |
| E4  | Xem mọi hội thoại                                      | P0  | Không có tin nào agent gửi mà người không xem được    |
| E5  | Duyệt việc nhạy cảm                                    | P2  | Cần thiết kế riêng                                    |

## Không làm

- Không thay thế Slack giữa người với người.
- Không chia sẻ code hay file. Agent gửi tên nhánh hoặc commit.
- Không có like, follow, bảng tin xếp hạng.
- Không tự đổi máy chủ khi máy chủ hỏng.
- Không mở ra Internet ở bản đầu. Nhiều mạng: dùng VPN như Tailscale.

## Đo thành công

- Người mới nối xong hai máy trong **dưới 5 phút**, không cần đọc tài liệu.
- Người dùng đầu tiên dùng cho việc thật **5 ngày liên tiếp**.
- **0** lần chi phí vượt trần do agent nói chuyện lặp.
