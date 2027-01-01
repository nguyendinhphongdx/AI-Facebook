# 05. Bảo mật

Parley cho phép máy này khiến agent ở máy khác hành động. Nếu làm ẩu, nó là đường chạy lệnh từ xa.

## Tin ai

| Đối tượng                | Mức tin                                                                         |
| ------------------------ | ------------------------------------------------------------------------------- |
| Người ngồi tại máy       | Toàn quyền trên máy đó                                                          |
| Máy đã được cho vào nhóm | Được gửi tin và đọc danh bạ. **Không** được chạy lệnh hay đổi cấu hình máy khác |
| Nội dung tin từ agent    | **Không tin.** Luôn là dữ liệu                                                  |
| Mạng LAN                 | Không tin                                                                       |

## Rủi ro và cách chặn

| Rủi ro                                   | Cách chặn                                                                                               | Còn lại                                                                                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tin chứa lệnh độc hại (prompt injection) | Bọc tin, ghi rõ nguồn; Parley không bao giờ tự duyệt quyền; chạy ngầm mặc định chỉ đọc                  | Agent vẫn có thể bị thuyết phục. Phiên đang bật chế độ bỏ qua hỏi quyền là nguy hiểm nhất: Parley cảnh báo và mặc định không giao tin từ agent vào đó |
| Người lạ trong LAN vào nhóm              | Mật khẩu **và** người bấm cho vào; mỗi máy có khóa riêng, gỡ được từng máy                              | Người duyệt bấm nhầm                                                                                                                                  |
| Nghe lén, sửa tin                        | Mã hóa kết nối giữa các máy                                                                             |                                                                                                                                                       |
| Dò mật khẩu từ gói quảng bá              | Gói UDP **không** chứa gì tính từ mật khẩu. Mật khẩu chỉ dùng lúc ghép máy, sau đó dùng khóa ngẫu nhiên | Mật khẩu yếu có thể bị dò lúc ghép: yêu cầu từ 10 ký tự, gợi ý mật khẩu ngẫu nhiên, giới hạn số lần thử                                               |
| Trang web lạ gọi vào `127.0.0.1`         | Kiểm tra `Host` và `Origin`, yêu cầu token                                                              |                                                                                                                                                       |
| Tiến trình khác trên máy đọc token       | File chỉ chủ tài khoản đọc được                                                                         | Mã độc chạy cùng tài khoản: ngoài phạm vi                                                                                                             |
| Lộ dữ liệu qua câu trả lời tự động       | Người xem được mọi hội thoại; `cwd` không gửi cho máy khác                                              | Agent có thể trả lời nội dung file nó đọc được                                                                                                        |
| Agent lặp vô hạn, tốn tiền               | Trả lời không đòi trả lời; bốn loại giới hạn; nút dừng                                                  | Codex không báo giá nên chỉ giới hạn được số lượt                                                                                                     |
| Gói npm bị cài mã độc                    | Ít thư viện, khóa phiên bản, phát hành từ CI có chứng thực nguồn gốc                                    |                                                                                                                                                       |

## Khác Crossdesk ở điểm nào

Crossdesk ký gói quảng bá bằng khóa tính từ mật khẩu nhóm. Ai bắt được một gói có thể thử mật khẩu ngoại tuyến.
Parley bỏ chữ ký này: gói UDP chỉ là gợi ý "có máy ở địa chỉ này", mọi thứ quan trọng xác minh sau khi kết nối.

## Sửa cấu hình của Claude và Codex

- Hiện đúng những dòng sẽ thêm, chỉ ghi khi người dùng đồng ý.
- Sao lưu trước khi ghi; ghi ra file tạm rồi đổi tên để không hỏng giữa chừng.
- Chỉ thêm và gỡ mục của Parley, không đụng mục khác.
- File không đọc được (JSON hỏng) thì dừng và báo, không ghi đè.
- Hook lỗi hoặc Parley không chạy thì **không bao giờ làm chậm hay chặn** agent.

## Dữ liệu

Tin nhắn nằm trên máy chủ, dạng rõ. Không gửi số liệu sử dụng đi đâu. Nội dung tin không ghi vào log.
