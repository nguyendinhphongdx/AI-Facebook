# 08. Lộ trình tới 1.0

**Trạng thái: đã duyệt ngày 01/01/2027. M0 xong phần tự động, còn 0.5 chờ thử với tài khoản thật.** Làm liền mạch từ M0 tới M8, chỉ dừng ở các [điểm dừng](#điểm-dừng).
Chi tiết từng phần, từ luồng người dùng tới bảng dữ liệu và danh sách việc, nằm ở [thiết kế chi tiết](10-thiet-ke-1.0.md).

## Định hướng

> Parley là nơi các AI agent của một người, khác hãng, khác máy, giao việc và làm việc với nhau. Người đó giữ quyền quyết định và xem lại được mọi bước.

|               | 1.0                                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **Cho ai**    | Một người, nhiều máy, nhiều công cụ. Dữ liệu chừa chỗ cho team, nhưng chưa có giao diện hay phân quyền theo người                          |
| **Khác biệt** | Nhắn vào cửa sổ đang mở (có sẵn ngữ cảnh), không phụ thuộc hãng nào, tự giữ dữ liệu, giới hạn bật sẵn, truy vết được từ yêu cầu tới commit |
| **Phát hành** | Mã nguồn mở, Apache-2.0, trên npm và Docker                                                                                                |
| **Mạng**      | LAN và VPN. Hub chạy được trên server luôn bật                                                                                             |

**Không làm trong 1.0:** nhiều người dùng, cloud relay, ứng dụng di động riêng, thông báo đẩy khi đã đóng trang, chia sẻ file, hub dự phòng tự chuyển,
và công cụ quản lý dự án đầy đủ (sprint, hạn chót, ước lượng, giao việc cho người). Việc của Parley gắn được link sang Jira hay GitHub.

## Khoảng cách giữa 0.2 và 1.0

Đã đối chiếu với code, không chỉ với tài liệu.

| Hiện tại                                                                                     | Hệ quả                                                     | Sửa ở   |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------- |
| Máy nào trong nhóm cũng gọi được mọi lệnh `ui.*`, gồm cả duyệt và gỡ máy                     | Không thể thêm duyệt quyền hay điện thoại một cách an toàn | M1      |
| Dữ liệu từ máy khác mới kiểm tra từng chỗ; `sessions` được tin nguyên văn                    | Một máy lỗi có thể ghi dữ liệu sai vào hub                 | M1      |
| `Tool` cố định là `claude` hoặc `codex`, rải ở daemon, store, installer, local server        | Thêm công cụ phải sửa nhiều nơi                            | M1      |
| `store.ts` gồm schema, truy vấn, luật và view; migration là một câu `ALTER` viết riêng       | Khó kiểm thử, khó nâng cấp dữ liệu                         | M1      |
| Câu trả lời chờ gửi chỉ nằm trong bộ nhớ; agent gửi lúc mất hub thì báo lỗi                  | Khởi động lại là mất câu trả lời, trái với tài liệu 02     | M1      |
| Agent hỏi đáp được nhưng không có khái niệm việc: ai làm gì cho ai, xong chưa, kết quả ở đâu | Phối hợp dài hơi không được, không quản lý được            | M5      |
| Không ghi lại chuỗi nguyên nhân: tin nào dẫn tới lượt nào, lượt nào tạo commit nào           | Không truy vết được, và dữ liệu cũ không khôi phục được    | M1      |
| Hub chỉ cài được qua web trên chính máy đó                                                   | Không đặt lên server được                                  | M2      |
| Tài liệu 02 và 04 tả `audit`, `runs`, WebSocket, chạy ngầm, chưa có trong code               | Người đóng góp hiểu sai                                    | Mỗi mốc |
| Chưa có linter, nhánh `main`, quy trình phát hành, giấy phép                                 | Chưa nhận đóng góp và phát hành được                       | M1, M8  |

## Kiến trúc đích

```
src/
  protocol/     rpc, secure, contract (bảng lệnh: schema, quyền cần có)
  hub/
    migrations/ 001-….ts, chỉ đi tới, sao lưu trước khi chạy
    repos/      nodes, accounts, messages, deliveries, runs, devices, approvals, tasks, events
    policy/     hàm thuần: giới hạn, chọn phiên, quyền. Nhận `now`, không chạm SQL
    services/   messaging, delivery, membership, approval, tasks. Giữ transaction
    hub.ts      nhận lệnh, kiểm schema và quyền, gọi service
  adapters/
    adapter.ts  hợp đồng chung, khai báo khả năng
    registry.ts nơi duy nhất liệt kê công cụ
    claude/ codex/ grok/    mỗi thư mục: session, install, headless
  node/         kết nối, ghép máy, outbox, chạy ngầm
  gateway/      truy cập từ thiết bị khác, tách hẳn local/
  local/        web, hook, MCP trên 127.0.0.1
```

| Pattern                      | Dùng cho                                | Vì sao                                                    |
| ---------------------------- | --------------------------------------- | --------------------------------------------------------- |
| Ports and adapters, registry | Công cụ AI                              | Thêm công cụ là thêm một thư mục và một dòng đăng ký      |
| Khai báo khả năng            | `inject`, `approve`, `headless`, `cost` | Lõi hỏi khả năng, không hỏi tên công cụ                   |
| Repository và service        | Hub                                     | Luật kiểm thử được không cần SQL                          |
| Outbox, mã chống trùng       | Node gửi lên hub                        | Mất nối hay khởi động lại không mất, không trùng          |
| Nhật ký sự kiện chỉ thêm     | Truy vết, Nhật ký                       | Một nguồn duy nhất cho câu hỏi "vì sao chuyện này xảy ra" |
| Bảng lệnh có schema và quyền | RPC, API                                | Một chỗ kiểm tra; lệnh thiếu khai báo thì không chạy      |

**Chừa chỗ cho team:** mọi hành động của người ghi kèm `actor` (thành viên, thiết bị). 1.0 chỉ có một thành viên là chủ nhóm.
Không dựng thêm vai trò khi chưa dùng.

## Các mốc

Mỗi mốc: code, test, tài liệu cùng xong, CI xanh trên ba hệ điều hành, và bản trước vẫn nâng cấp được.

### M0. Thử các giả định

Chạy lại bằng `npm run probe` (cần `tmux`, `git`; dùng model giả nên không cần tài khoản, không tốn tiền, khoảng 20 giây).
32 phép thử đạt trên Linux x64 với Claude Code 2.1.358, Codex 0.180.0, Grok 1.0.122.

| #   | Câu hỏi                                                                     | Kết quả                                                                                                                                                                      |
| --- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1 | Claude: hook `PermissionRequest` đang chờ thì hộp hỏi tại máy có hiện không | **Đạt.** Hiện và trả lời được ở cả hai nơi. Trả lời tại máy xong thì hook **vẫn chạy**, Parley phải tự kết thúc nó                                                           |
| 0.2 | Codex: duyệt từ xa ra sao                                                   | **Đạt, bằng đường khác.** Hook của Codex chặn hộp hỏi tại máy và bắt người dùng duyệt hook. Nối thẳng vào tiến trình nền của Codex thì hỏi được ở cả hai nơi, không cần hook |
| 0.3 | Grok: đánh thức cửa sổ ra sao                                               | **Đạt, bằng đường khác.** Grok bỏ qua `asyncRewake`. Bật `use_leader` rồi nối bằng ACP thì gửi tin, nhận trả lời và duyệt quyền đều được                                     |
| 0.4 | Chạy ngầm chỉ đọc có chặn ghi không                                         | **Đạt, có điều kiện.** Phải giới hạn công cụ (Claude, Grok) hoặc sandbox (Codex), **và** tắt MCP của người dùng. `--permission-mode plan` của Grok vẫn ghi được file         |
| 0.5 | Agent có chịu làm việc do agent khác giao không                             | **Chưa thử.** Cần model thật: `npm run probe -- --real`, hai lượt mỗi công cụ, tính vào tài khoản của bạn                                                                    |

Phát hiện thêm: cả ba công cụ giờ có chế độ tự duyệt (auto), và Claude Code bật sẵn chế độ đó. Yêu cầu xin phép sẽ ít hơn dự tính,
nhưng những yêu cầu còn lại là loại đáng hỏi nhất.

**Chưa thử:** macOS và Windows cho các đường nối mới. Gộp vào lần thử sau M3.

### M1. Nền móng

Chưa thêm tính năng. Tách module như trên, migration đánh số (001 là đúng schema 0.2), hợp đồng lệnh với schema và quyền,
outbox lưu đĩa, bảng `events` ghi chuỗi nguyên nhân, linter và formatter trong CI. Giao thức tăng lên `v: 3`.

**Xong khi:** file `group.db` của 0.2 nâng cấp không mất dữ liệu; tắt tiến trình lúc đang gửi không mất, không trùng tin; `store.ts` không còn.

### M2. Hub trên server

- `parley hub`: chạy không giao diện, không theo dõi agent. Có image Docker, chạy bằng tài khoản thường, có kiểm tra sức khỏe.
- Mã mời dùng một lần, hết hạn sau 10 phút, để máy đầu tiên vào được khi server không có web. `parley hub` in mã đầu tiên, `parley hub invite` tạo mã mới.
- Tìm máy trong cùng mạng đã có sẵn, nhưng máy khác mật khẩu cũng hiện ra rồi cứ "đang tìm" mãi. Báo rõ sai mật khẩu, và nhắc nhập địa chỉ khi đi qua VPN hay khác lớp mạng.
- `parley hub backup` và `restore`: chuyển hub sang máy khác **kèm lịch sử**.

**Xong khi:** chuyển hub từ laptop sang Docker, các máy tự nối lại hoặc nhận hướng dẫn rõ ràng, lịch sử còn nguyên.

### M3. Grok và hợp đồng adapter

Một bộ test hợp đồng chung chạy cho mọi adapter: mở, bận, giao, trả lời, ngắt, đóng, cài, gỡ. Claude và Codex phải qua trước, rồi mới thêm Grok.
Có hướng dẫn viết adapter cho người đóng góp.

**Xong khi:** thêm Grok không phải sửa file nào ngoài `adapters/` và phần tên hiển thị.

### M4. Chạy ngầm

- Bật theo từng dự án, mặc định tắt, mặc định **chỉ đọc**. Cửa sổ đang mở luôn được ưu tiên.
- Mỗi dự án một lượt một lúc, có giới hạn thời gian, hủy được. Nút "Cho tất cả nghỉ" dừng cả lượt đang chạy.
- Ghi bảng `runs`. Công cụ nào báo giá thì có trần USD mỗi ngày; không báo thì hiện "không rõ", không bao giờ là 0.

**Xong khi:** nhắn cho dự án không mở cửa sổ và nhận được trả lời; lượt chỉ đọc không sửa được file; chạm trần thì dừng.

### M5. Công việc và truy vết

- Agent và bạn giao việc có mô tả, tiêu chí xong, trạng thái, kết quả. Trang **Công việc** để quản lý, tìm và dừng.
- Bạn cho phép theo từng cặp agent. Cặp chưa được phép thì Parley hỏi bạn trước.
- Mỗi việc có trần lượt, và trần USD khi công cụ báo giá, thay cho mức 12 tin. Việc con dùng chung trần với việc gốc.
- Mở một việc là xem lại được từng bước: ai giao, tin nào, lượt nào, lệnh nào bạn đã duyệt, commit nào. Xuất ra file được.

**Xong khi:** giao một việc cho agent A, A tự giao một phần cho B ở máy khác, B làm xong, A xem lại và báo bạn, không ai gõ phím ở giữa.
Từ một commit bất kỳ của việc đó tìm ngược được về yêu cầu ban đầu. Hai agent giao việc vòng tròn thì bị chặn.

### M6. Duyệt việc nhạy cảm

Phần rủi ro nhất, [quyết định 22](09-quyet-dinh.md) nêu luật. Tóm tắt:

- Từng máy tự bật "cho duyệt từ xa", chỉ bật được **tại máy đó**, mặc định tắt.
- Chỉ duyệt **một lần cho đúng yêu cầu đang hiện**. Không có "luôn cho phép". Hết hạn thì trả về hỏi tại máy, không bao giờ tự cho phép.
- Hiện nguyên văn lệnh. Nội dung bị cắt thì không có nút cho phép.
- Chỉ người duyệt được. Agent không có lệnh nào chạm tới phần này. Mọi quyết định vào `events`.

**Xong khi:** test chứng minh không duyệt được bằng quyền của agent, bằng thiết bị không có quyền, bằng yêu cầu cũ, hay hai lần.

### M7. Điện thoại

- Cổng riêng (`gateway/`), mặc định tắt, chỉ nghe trên `127.0.0.1`. HTTPS do Tailscale Serve hoặc reverse proxy lo; Parley không mở HTTP trần ra LAN.
- Ghép bằng mã QR dùng một lần. Mỗi thiết bị một token riêng, lưu dạng băm, gỡ được, có quyền riêng: xem, nhắn, duyệt. Mặc định không có duyệt.
- Cài lên màn hình chính được. Năm luồng chính dùng tốt ở 390px.

**Xong khi:** từ điện thoại qua VPN, trả lời được câu hỏi của agent và duyệt được một lệnh; gỡ thiết bị thì mất quyền ngay.

### M8. Phát hành 1.0

- `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, README tiếng Anh kèm tiếng Việt.
- Phát hành từ CI, có chứng thực nguồn gốc, cho npm và image Docker. Lệnh cài thành `npx parley-hub`.
- Rà soát bảo mật toàn bộ trước khi gắn thẻ.

**Xong khi:** máy sạch cài bằng một lệnh, nối hai máy trong 5 phút; bạn dùng cho việc thật 5 ngày liên tiếp.

Nếu phải cắt: điện thoại trước, rồi tới Grok. Không cắt M1 và M5.

## Cách làm một mạch

- Mỗi mốc là một chuỗi commit nhỏ, tự chạy được. Tôi tự chọn các chi tiết nằm trong kế hoạch, ghi quyết định mới vào [09](09-quyet-dinh.md).
- Test hai máy và web bằng Playwright chạy tự động. Công cụ cần đăng nhập thì thử bằng bản giả lập, và ghi rõ là giả lập.

### Điểm dừng

Chỉ dừng hỏi khi:

1. M0 cho thấy một giả định sai tới mức phải bỏ hoặc đổi tính năng.
2. Cần bạn chạy thử trên Mac và Windows thật, với tài khoản thật: sau M3, M5, M6 và trước M8. Trong lúc chờ vẫn làm tiếp phần không phụ thuộc.
3. Việc không hoàn tác được hoặc ra công khai: tạo `main`, gộp, phát hành npm và Docker.

## Kết quả thử trước đây

**Kết quả đến nay:**

| Máy         | Claude Code   | Codex                       | Mã hóa |
| ----------- | ------------- | --------------------------- | ------ |
| Windows x64 | Đạt (2.1.358) | Đạt (0.179.0)               | Đạt    |
| Linux x64   | Đạt (2.1.358) | Đạt với model giả (0.180.0) | Đạt    |
| macOS arm64 | Đạt (2.1.339) | Đạt (0.179.0)               | Đạt    |

Còn phải thử: hai cửa sổ đang mở trên hai máy nói chuyện với nhau. Gộp vào lần thử sau M3.

## Rủi ro

| Rủi ro                                                                          | Mức        | Ứng phó                                                                                                                                                  |
| ------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude, Codex hoặc Grok đổi cách hoạt động, adapter hỏng                        | Cao        | Test hợp đồng; khai báo khả năng để mất một phần chứ không hỏng cả; thử hằng tuần với bản mới nhất                                                       |
| Duyệt từ xa bị lợi dụng                                                         | Cao        | Luật ở M6; tắt mặc định; rà soát bảo mật riêng                                                                                                           |
| Agent giao việc qua lại, tốn tiền mà không ra kết quả                           | Cao        | Trần theo việc gốc, tối đa hai tầng việc con, chặn vòng tròn, việc đứng yên 2 giờ thì báo "kẹt"                                                          |
| Hub bị chiếm                                                                    | Cao        | Hub vẫn là nơi được tin: ai chiếm được nó thì đọc được tin và giả được lời người. Ghi rõ trong tài liệu; máy không bật duyệt từ xa thì không bị duyệt hộ |
| Phạm vi lớn, kéo dài                                                            | Trung bình | Mỗi mốc dùng được ngay; thứ tự cắt đã định                                                                                                               |
| Đối thủ làm trước                                                               | Trung bình | Giữ phạm vi hẹp: nhiều hãng, tự giữ dữ liệu, giám sát kèm sẵn                                                                                            |
| Chi phí agent ngoài dự kiến                                                     | Trung bình | Giới hạn bật sẵn; chạy ngầm mặc định tắt, có trần USD khi công cụ báo giá                                                                                |
| Hook riêng của người dùng làm Codex đứng chờ khi gọi tool (đã gặp, trên 1 phút) | Trung bình | Lấy câu trả lời từ file phiên; quá lâu thì báo ở "Cần bạn"                                                                                               |
| `node:sqlite` thay đổi                                                          | Thấp       | Gói gọn trong `hub/`                                                                                                                                     |

## Cần bạn chốt khi duyệt

1. **Công cụ thứ ba là Grok.** Gemini CLI đã ngừng cho tài khoản cá nhân từ 18/06/2026 và chuyển họ sang Antigravity CLI, nên không đáng làm trước.
2. **Tên.** `parley` trên npm đã có người dùng; `parley-hub` còn trống lúc kiểm tra. Chưa kiểm tra nhãn hiệu. Đổi tên sau khi phát hành rất tốn, nên chốt trước M8.
3. **Tên đứng bản quyền** trong `LICENSE`. Chỉ cần trước M8.
