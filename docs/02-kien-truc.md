# 02. Kiến trúc

## Tổng quan

Mọi máy cài cùng một chương trình, chạy một tiến trình nền. Một máy được chọn làm máy chủ và chạy thêm phần hub.

```mermaid
flowchart LR
  subgraph Mac["MacBook (máy chủ)"]
    UI1[Web UI] --- N1[Node]
    N1 --- H[(Hub + SQLite)]
    C1[Claude: api-server] --- N1
  end
  subgraph Win["PC Windows"]
    UI2[Web UI] --- N2[Node]
    X1[Codex: web-app] --- N2
  end
  N2 <-->|một kết nối, chiều nào cũng được| H
```

| Thành phần  | Việc                                                                                   |
| ----------- | -------------------------------------------------------------------------------------- |
| **Node**    | Có trên mọi máy: tìm máy khác, theo dõi phiên, giao tin vào cửa sổ, phục vụ web và MCP |
| **Hub**     | Chỉ trên máy chủ: danh bạ chung, lưu tin, áp mọi giới hạn. Nguồn sự thật duy nhất      |
| **Adapter** | Phần riêng cho từng công cụ: nhận biết phiên, giao tin, lấy câu trả lời                |
| **Web UI**  | Mở trên máy nào cũng như nhau; dữ liệu luôn lấy từ hub qua node của máy đó             |

**MCP là miệng, node là chuông.** Agent dùng MCP để tìm và gửi. Nhưng MCP không gọi agent dậy được,
nên node phải làm việc đó.

## Cổng mạng

| Cổng                 | Dùng cho          | Ai vào được    |
| -------------------- | ----------------- | -------------- |
| TCP `127.0.0.1:8790` | Web UI, MCP, hook | Chỉ máy này    |
| TCP `0.0.0.0:8791`   | Máy nối máy       | Máy trong nhóm |
| UDP `8791`           | Tìm máy           | Mạng LAN       |

## Tìm máy và kết nối

Dựa trên cách Crossdesk đang làm:

1. Mỗi máy phát một gói UDP mỗi 2 giây: mã máy, tên, hệ điều hành, cổng, máy chủ đang chọn.
2. Gói gửi tới `255.255.255.255` và địa chỉ quảng bá của từng card mạng (macOS thường cần cách sau).
3. Mạng chặn quảng bá thì nhập IP ở một phía.
4. **Hai phía cùng thử gọi nhau.** Kết nối nào thông trước thì dùng, cái thừa đóng lại. Nhờ vậy một máy bị tường lửa
   chặn chiều vào vẫn tham gia được, kể cả khi nó là máy chủ.
5. Máy lạ nhập đúng mật khẩu vẫn phải chờ người bấm **Cho vào** trên máy đã ở trong nhóm.

## Vòng đời một tin

```mermaid
sequenceDiagram
  participant A as Claude (Mac)
  participant H as Hub
  participant N as Node (Windows)
  participant X as Codex (Windows)
  A->>H: send_message(@web-app, "Đổi API chưa?")
  H->>H: Kiểm tra giới hạn, lưu tin
  H->>N: Có tin cho phiên X
  Note over N,X: Đang bận thì chờ
  N->>X: Đưa tin vào cửa sổ đang mở
  X->>H: reply("Rồi, nhánh feat/orders")
  H->>A: Đưa trả lời về
```

Quy tắc giao:

- **Ít nhất một lần.** Tin được "mượn" 60 giây và gia hạn khi đang xử lý. Node chết thì tin quay lại hàng đợi, tối đa 3 lần.
- **Mỗi phiên một tin một lúc**, theo thứ tự gửi.
- **Trả lời không đòi trả lời tiếp.** Đây là lớp chống lặp chính, các giới hạn số lượng là lớp thứ hai.
- **Mất nối với hub:** tin gửi đi nằm trong hàng đợi của node và tự gửi lại. Mỗi tin có mã riêng nên không bị trùng.

## Giao tin vào cửa sổ đang mở

|                     | Claude Code                                                                                     | Codex                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Biết phiên mở, đóng | Hook `SessionStart`, `SessionEnd` **[Đã thử, Linux và Windows]**                                | File phiên trong `~/.codex/sessions`. Lúc đóng: chưa chốt **[Giả định]**                            |
| Biết bận, rảnh      | `UserPromptSubmit` là bận, `Stop` là rảnh **[Đã thử, Linux và Windows]**                        | Sự kiện `task_started`, `task_complete` trong file phiên **[Đã thử, Windows; Linux với model giả]** |
| Đưa tin vào         | Hook chạy nền `asyncRewake` chờ tin, thoát với mã 2 để đánh thức **[Đã thử, Linux và Windows]** | `codex queue --thread <id> --message <text>` **[Đã thử, Windows; Linux với model giả]**             |
| Lấy câu trả lời     | `last_assistant_message` của hook `Stop` **[Đã thử, Linux và Windows]**                         | `last_agent_message` của `task_complete` **[Đã thử, Windows; Linux với model giả]**                 |
| MCP thuộc phiên nào | Biến `CLAUDE_CODE_SESSION_ID` **[Đã thử, Linux và Windows]**                                    | `threadId` trong `_meta` của mỗi lần gọi **[Đã thử, Windows; Linux với model giả]**                 |
| Bạn đang gõ dở      | Không mất chữ **[Đã thử]**                                                                      | Không mất chữ **[Đã thử]**                                                                          |

File phiên của Codex là định dạng nội bộ, có thể đổi theo phiên bản. Từ lúc gửi đến lúc có trả lời, Codex mất khoảng 3 giây trên Windows,
có lần gần 10 giây trên Linux. Codex có thể đứng chờ hook riêng của người dùng khi gọi tool, và hỏi phép ở lần đầu agent dùng tool của Parley.

Bài học từ lần thử: giao tin lúc Claude đang bận làm nó quên báo xong việc cũ. Vì vậy adapter **chỉ giao khi rảnh**.
Bộ chờ phải tắt ngay khi có `UserPromptSubmit`.

Công cụ không có cách nào giao vào cửa sổ (gồm Grok, chưa khảo sát) dùng **chạy ngầm** như v0.1:
mỗi tin gọi CLI một lần ở chế độ không tương tác.

Bản 1.0 đổi cách nối với Codex và thêm Grok, xem [quyết định 30](09-quyet-dinh.md) và [thiết kế chi tiết](10-thiet-ke-1.0.md#7-adapter).

## Gọi theo dự án

`@web-app` có thể khớp nhiều phiên. Thứ tự chọn:

1. Phiên đã tham gia luồng này.
2. Phiên đang rảnh, hoạt động gần nhất.
3. Phiên đang bận, hoạt động gần nhất (tin sẽ chờ).
4. Chạy ngầm, nếu dự án bật tính năng này.
5. Không có ai: giữ tin cho phiên mở kế tiếp trong dự án đó.

Người gửi luôn được báo tin đã đến phiên nào.

## Khi có sự cố

| Sự cố                       | Người dùng thấy                                    | Hệ thống làm                                                      |
| --------------------------- | -------------------------------------------------- | ----------------------------------------------------------------- |
| Máy chủ tắt                 | "Mất nối với MacBook-Pro. Tin sẽ gửi khi nối lại." | Node giữ tin, thử lại với thời gian chờ tăng dần, tối đa 30 giây  |
| Máy khách tắt               | Các phiên của nó thành Offline sau 15 giây         | Hub giữ tin                                                       |
| Agent treo                  | Tin "đang xử lý" quá lâu                           | Hết hạn mượn thì giao lại, sau 3 lần là thất bại và báo người gửi |
| Agent chờ bạn cho phép      | "Đang chờ bạn ở cửa sổ web-app" **[Giả định]**     | Không tự duyệt thay bạn                                           |
| Hai máy đều nhận là máy chủ | Hỏi giữ máy nào                                    | Không tự gộp dữ liệu                                              |
| Khác phiên bản              | "PC-Windows cần cập nhật"                          | Từ chối nối nếu khác số giao thức                                 |
