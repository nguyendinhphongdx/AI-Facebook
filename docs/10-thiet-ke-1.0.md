# 10. Thiết kế chi tiết cho 1.0

**Trạng thái: đã duyệt** cùng [lộ trình](08-lo-trinh.md). Tài liệu này nói _làm thế nào_; lộ trình nói _theo thứ tự nào_.
Chỗ nào phụ thuộc kết quả M0 thì ghi rõ **[Giả định]**. Khi một phần đã có trong code, nội dung của nó chuyển về tài liệu 02 đến 07.

## 1. Luồng người dùng

| #   | Luồng                        | Các bước                                                                                                                                          | Khi hỏng                                                                             |
| --- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| U1  | Đặt hub lên server           | Chạy `parley hub` trên server, lệnh in ra mã mời → trên laptop chọn "Một server luôn bật", nhập địa chỉ và mã → vào nhóm ngay, không cần ai duyệt | Mã sai, hết hạn hay đã dùng: nói rõ là trường hợp nào và lệnh tạo mã mới             |
| U2  | Chuyển hub có sẵn lên server | `parley hub backup` trên máy cũ → `parley hub restore` trên server → mỗi máy chọn hub mới                                                         | Máy cũ vẫn chạy: từ chối nhận tin mới sau khi đã xuất, để không có hai bản khác nhau |
| U3  | Duyệt lệnh từ xa             | Agent xin phép → mục Cần bạn → xem nguyên văn lệnh → Cho chạy một lần, hoặc Không cho                                                             | Hết hạn, máy tắt, đã trả lời tại máy: hiện lý do, không có nút                       |
| U4  | Gọi dự án không mở cửa sổ    | Bật "Chạy ngầm" ở Chi tiết, chọn chỉ đọc và trần USD → nhắn như bình thường                                                                       | Hết trần, quá giờ, công cụ lỗi: báo ngay dưới tin đã gửi                             |
| U5  | Ghép điện thoại              | Thiết bị → Thêm thiết bị → quét QR → Cho vào → cấp quyền nếu muốn                                                                                 | Điện thoại không vào được địa chỉ: trang Thiết bị nhắc kiểm tra VPN                  |
| U6  | Mất điện thoại               | Thiết bị → Gỡ                                                                                                                                     | Có hiệu lực ngay, kể cả kết nối đang mở                                              |
| U7  | Giao việc cho agent          | Công việc → Giao việc, hoặc agent tự giao khi cần → bên nhận làm, báo kết quả → bên giao xem lại                                                  | Bên nhận từ chối, kẹt, hết trần: việc lên mục Cần bạn                                |
| U8  | Xem lại chuyện gì đã xảy ra  | Mở việc, hoặc tìm theo commit, nhánh, agent → đọc diễn biến → mở phiên gốc trên máy đó                                                            | Phiên gốc đã bị công cụ xóa: nói rõ, vẫn còn diễn biến trong Parley                  |

Các màn hình đã vẽ: Cần bạn, Bảng tin, Công việc, Chi tiết một việc, Trò chuyện có yêu cầu xin phép, Chạy ngầm, Máy, Thiết bị, Thêm thiết bị, Nhật ký, Chọn nơi giữ tin nhắn,
sáu màn hình điện thoại, sáu trạng thái của yêu cầu xin phép, và bản tối. Màu, chữ và component giữ nguyên như [tài liệu 07](07-giao-dien.md);
phần mới chỉ có một trạng thái chấm: **vòng rỗng xanh lá** là "chạy ngầm khi được gọi".

## 2. Ai được làm gì

Quyền gắn với **nơi gọi**, không gắn với tên lệnh. Hub kiểm ở một chỗ, trước khi vào service.

| Nơi gọi                       | `view`        | `send`        | `approve`         | `manage`          |
| ----------------------------- | ------------- | ------------- | ----------------- | ----------------- |
| Máy đầu tiên của nhóm         | có            | có            | có                | có                |
| Máy vào sau                   | có            | có            | cấp riêng         | cấp riêng         |
| Điện thoại, trình duyệt từ xa | có            | cấp riêng     | cấp riêng         | **không bao giờ** |
| Agent, qua MCP                | chỉ `agent.*` | chỉ `agent.*` | **không bao giờ** | **không bao giờ** |

- `manage`: cho máy vào, gỡ, cấp quyền, đổi giới hạn, bật chạy ngầm, cho phép lâu dài một cặp agent giao việc.
- `approve`: duyệt một lệnh, hoặc cho giao **một** việc.
- **Thay đổi so với 0.2:** hiện máy nào cũng duyệt và gỡ được máy khác. Khi nâng cấp, chỉ máy đang giữ tin nhắn có `manage`; máy khác được cấp lại ở trang Máy.
- Người ngồi tại máy luôn trả lời được yêu cầu xin phép của chính máy đó, trong cửa sổ agent như trước nay.

## 3. Hợp đồng lệnh

Mỗi lệnh khai báo một lần trong `protocol/contract.ts`. Hub, node, web và gateway dùng chung kiểu sinh ra từ đó.

```ts
export const contract = {
  'approvals.decide': command({
    scope: 'approve',
    input: object({ id: uuid, digest: hex(64), allow: boolean }),
    output: object({ status: oneOf('allowed', 'denied') }),
  }),
  // …
} satisfies Contract;
```

- Bộ kiểm tra schema tự viết, nhỏ, trong `protocol/schema.ts`: giữ [quyết định 13](09-quyet-dinh.md), không có thư viện lúc chạy.
- Lệnh không có trong bảng thì bị từ chối. Test duyệt cả bảng để chắc mọi lệnh đều có `scope`.
- Khác `v` thì từ chối nối và nhắc cập nhật, như hiện nay. 1.0 không hỗ trợ hai phiên bản giao thức cùng lúc.

| Nhóm            | Lệnh                                                                                                                                                            | Quyền                    |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Máy báo lên hub | `sessions.sync`, `deliveries.answer`, `runs.update`, `approvals.open`, `approvals.close`                                                                        | là máy đã vào nhóm       |
| Agent           | `agent.find`, `agent.send`, `agent.post`, `agent.feed`, `agent.activity`, `agent.assignTask`, `agent.updateTask`, `agent.listTasks`                             | phiên thuộc đúng máy gọi |
| Xem             | `state.get`, `conversations.get`, `tasks.list`, `tasks.get`, `events.list`, `events.export`                                                                     | `view`                   |
| Nhắn            | `messages.send`, `posts.create`, `posts.comment`, `posts.like`, `threads.continue`, `threads.stop`, `group.pause`, `tasks.create`, `tasks.stop`, `tasks.review` | `send`                   |
| Duyệt           | `approvals.decide`, `tasks.allow`                                                                                                                               | `approve`                |
| Quản lý         | `nodes.approve`, `nodes.remove`, `nodes.grant`, `accounts.update`, `delegations.set`, `invites.create`, `devices.approve`, `devices.remove`, `devices.grant`    | `manage`                 |
| Hub gọi máy     | `deliver`, `runs.cancel`, `approvals.decided`, `changed`                                                                                                        | chỉ hub                  |

**Việc chỉ làm được tại máy** không có trong bảng này mà nằm ở `local/`: nối công cụ, tự chạy khi bật máy, và **bật duyệt từ xa**.

Lệnh ghi từ máy lên hub đều mang `clientId` do bên gửi tạo. Hub gặp lại `clientId` cũ thì trả kết quả cũ.

## 4. Dữ liệu

Migration 001 đúng bằng schema 0.2. 002 thêm phần dưới đây. Trước khi chạy, file được sao lưu bằng `VACUUM INTO`; lỗi thì dừng, giữ nguyên file cũ.

| Bảng          | Thay đổi                                                                                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `members`     | **Mới.** `id`, `name`. 1.0 có đúng một dòng                                                                                                                                                             |
| `nodes`       | Thêm `member_id`, `can_approve`, `can_manage`, `remote_approval` (máy tự báo, chỉ để hiện)                                                                                                              |
| `accounts`    | Thêm `headless` (`off`, `read`, `write`), `usd_cap`                                                                                                                                                     |
| `messages`    | Thêm `client_id` (duy nhất theo máy), `actor_id`, `task_id`, `run_id` (lượt đã gửi tin này)                                                                                                             |
| `runs`        | **Mới.** `id`, `delivery_id`, `account_id`, `task_id`, `session_id`, `head_before`, `head_after`, `mode` (`window`, `headless`), `status`, `started_at`, `ended_at`, `usd` (trống là không rõ), `error` |
| `approvals`   | **Mới.** `id`, `account_id`, `node_id`, `tool`, `body`, `body_length`, `digest`, `status`, `expires_at`, `decided_by`, `decided_at`                                                                     |
| `devices`     | **Mới.** `id`, `member_id`, `name`, `token_hash`, `can_send`, `can_approve`, `approved`, `created_at`, `last_seen`                                                                                      |
| `invites`     | **Mới.** `code_hash`, `kind` (`node`, `device`), `expires_at`, `used_at`, `attempts`                                                                                                                    |
| `tasks`       | **Mới.** `id`, `number`, `parent_id`, `root_id`, `title`, `brief`, `done_when`, `from_id`, `to_id`, `status`, `result`, `branch`, `link`, `turn_cap`, `usd_cap`, `created_at`, `updated_at`             |
| `delegations` | **Mới.** `from_id`, `to_id`, `turn_cap`, `created_by`, `created_at`                                                                                                                                     |
| `events`      | **Mới.** `seq`, `id`, `at`, `type`, `actor_kind`, `actor_id`, `task_id`, `run_id`, `cause_id`, `target`, `detail`                                                                                       |

- `events` là nguồn duy nhất cho trang Nhật ký và phần Diễn biến của việc. Trigger của SQLite chặn sửa và xóa. Xem [mục 6](#6-truy-vết).
- Lệnh đã duyệt được ghi nguyên văn và có thể chứa bí mật, nên `events` được bảo vệ như tin nhắn.
- 1.0 **không tự xóa** dữ liệu cũ. Trang Máy hiện dung lượng đang dùng.
- Máy thường có thêm `outbox.db`: câu trả lời và tin chưa gửi được lên hub.

## 5. Trạng thái

**Yêu cầu xin phép**

```mermaid
stateDiagram-v2
  [*] --> pending: máy đã bật duyệt từ xa
  [*] --> notice: máy chưa bật, hoặc lệnh không hiện hết được
  pending --> allowed: cho chạy một lần
  pending --> denied: không cho
  pending --> expired: quá 10 phút, hoặc máy mất nối
  pending --> answered: đã trả lời tại máy
  notice --> answered
```

Một quyết định chỉ có hiệu lực khi qua đủ các bước, kiểm **hai lần, ở hub và ở máy đích**:

1. Hub: nơi gọi có `approve`; yêu cầu còn `pending`, chưa hết hạn; `digest` khớp nội dung đang lưu. Đổi trạng thái trong một transaction nên chỉ người đầu tiên thắng.
2. Máy đích: đang bật duyệt từ xa; đúng yêu cầu mình đang giữ; `digest` khớp nội dung gốc; chưa hết hạn.
3. Trả về công cụ đúng một quyết định cho đúng lần gọi đó, không kèm thay đổi luật quyền nào.

Lệnh dài hơn 4.000 ký tự thì từ xa chỉ từ chối được, không cho phép được.

Cả ba công cụ đều hỏi được **cùng lúc** tại máy và từ xa; ai trả lời trước thì tính **[Đã thử, Linux với model giả]**.

- Claude: giữ hook `PermissionRequest` mở. Trả lời tại máy thì hook không tự dừng, nên Parley kết thúc nó khi thấy sự kiện kế tiếp của phiên, hoặc file phiên dài ra.
- Codex, Grok: nhận và trả lời câu hỏi qua kết nối tới tiến trình nền. Chỉ dùng lựa chọn một lần (`accept`, `allow_once`), bỏ qua các lựa chọn "luôn cho phép".

**Lượt chạy ngầm:** `queued → running → done | failed | timeout | cancelled | over_budget`

- Cửa sổ của dự án mở ra khi đang có lượt chạy ngầm: lượt đó chạy nốt, tin kế tiếp vào cửa sổ.
- Mỗi cuộc trò chuyện giữ một mã phiên để nối tiếp ngữ cảnh. Không nối được thì mở phiên mới và ghi rõ trong tin.
- Mặc định 10 phút mỗi lượt. Dừng bằng cách kết thúc cả cây tiến trình; Windows và POSIX có cách riêng trong `platform.ts`.
- Trần USD kiểm trước mỗi lượt. Một lượt có thể vượt trần một chút, vì giá chỉ biết khi xong.

**Công việc**

```mermaid
stateDiagram-v2
  [*] --> waiting: cặp agent chưa được phép
  [*] --> queued: đã được phép, hoặc do bạn giao
  waiting --> queued: bạn cho giao
  waiting --> stopped: bạn không cho
  queued --> active: bên nhận bắt đầu
  queued --> declined: bên nhận từ chối, kèm lý do
  active --> blocked: kẹt, hết trần, hoặc đứng yên 2 giờ
  blocked --> active
  active --> review: bên nhận báo xong, kèm kết quả
  review --> active: bên giao yêu cầu sửa
  review --> done: bên giao đồng ý
  active --> stopped: bạn dừng
```

- **Ai được đánh thức:** bên giao chỉ bị đánh thức khi việc sang `review`, `blocked` hay `declined`. Báo tiến độ chỉ ghi lại, không tốn lượt của ai.
- **Hết lượt mà chưa báo xong:** lời cuối của lượt được ghi thành tiến độ. Parley không tự thúc agent làm tiếp; đứng yên 2 giờ thì báo kẹt.
- **Trần:** mặc định 20 lượt mỗi việc do agent giao, 40 với việc bạn giao. Việc con trừ vào trần của việc gốc. Tin nhắn thuộc một việc không tính vào mức 12 tin.
- **Chống vòng:** tối đa hai tầng việc con. Không giao ngược cho agent đã có mặt trong chuỗi giao việc.
- **Quyền không đổi:** được giao việc không làm bên nhận có thêm quyền nào. Lệnh vẫn xin phép như thường; chạy ngầm chỉ đọc thì chỉ nhận được việc đọc.
- Cửa sổ làm mọi việc không hỏi vẫn cần bật riêng "nhận tin từ agent khác", kể cả khi cặp đã được phép.
- Việc không bao giờ tự xong: luôn do bên giao hoặc bạn đồng ý.

Agent dùng ba tool MCP: `assign_task`, `update_task`, `list_tasks`. Khi giao, Parley nói rõ với bên nhận: ai giao, người dùng đã cho phép thế nào,
phạm vi và tiêu chí xong. Nội dung mô tả vẫn nằm trong thẻ có mã ngẫu nhiên. Agent có chịu làm theo không là **[Giả định]** 0.5.

## 6. Truy vết

Mỗi sự kiện ghi `cause_id`, là sự kiện đã gây ra nó. Nhờ vậy đi được cả hai chiều: từ yêu cầu xuống commit, và từ commit ngược lên yêu cầu.

```mermaid
flowchart LR
  A[Bạn giao việc] --> B[Lượt của web-app]
  B --> C[Tin hỏi api-server] --> D[Lượt của api-server] --> E[Câu trả lời]
  E --> F[Lượt của web-app] --> G[Xin phép, bạn duyệt] --> H[Commit]
```

| Ghi lại                                                  | Lấy từ đâu                                      |
| -------------------------------------------------------- | ----------------------------------------------- |
| Giao, nhận, từ chối, tiến độ, kết quả, xem lại, dừng     | Hub                                             |
| Tin nhắn, lần giao, lượt: bắt đầu, kết thúc, giá         | Hub và node                                     |
| Xin phép và quyết định: ai, từ thiết bị nào, sau bao lâu | Hub                                             |
| Thay đổi quyền, máy, thiết bị, giới hạn                  | Hub                                             |
| Commit và nhánh trong lúc chạy lượt                      | Node đọc git trước và sau mỗi lượt              |
| Phiên gốc                                                | Mã phiên và máy, để mở lại đúng cuộc trò chuyện |

**Giới hạn cần biết, và phải nói rõ trên giao diện:**

- Parley **không** chép từng thao tác bên trong cửa sổ agent. Muốn xem thì mở phiên gốc trên máy đó; công cụ có thể tự xóa phiên cũ.
- Hai cửa sổ cùng làm trong một thư mục thì commit được ghi là "trong lúc lượt này chạy", không khẳng định ai tạo.
- Thay đổi chưa commit chỉ ghi số file, không ghi nội dung.
- `events` chống sửa nhầm, không chống được người có toàn quyền trên máy giữ tin nhắn.

Xuất một việc ra JSON Lines hoặc Markdown. Việc con nằm trong cùng file với việc gốc.

## 7. Adapter

```ts
interface ToolAdapter {
  readonly id: ToolId;
  readonly name: string;
  readonly capabilities: {
    inject: boolean; // đưa tin vào cửa sổ đang mở
    headless: boolean;
    readOnly: boolean; // đã chứng minh chế độ chỉ đọc chặn được ghi
    approve: boolean; // trả quyết định về được cho công cụ
    cost: boolean;
  };
  installer: ToolInstaller; // state, connect, disconnect, refresh
  sessions?: SessionSource; // start, stop, list, deliver, và các sự kiện
  headless?: HeadlessRunner; // run(request, signal): Promise<RunResult>
}
```

| Khả năng                | Claude Code                                  | Codex                                                      | Grok                                                |
| ----------------------- | -------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------- |
| Kết nối                 | Hook                                         | WebSocket tới tiến trình nền, qua `codex app-server proxy` | ACP, qua `grok agent --leader stdio`                |
| `inject`                | `asyncRewake`                                | `turn/start`                                               | `session/prompt`                                    |
| Biết bận, rảnh          | Hook                                         | `thread/status/changed`                                    | Sự kiện của phiên                                   |
| `approve`               | Hook `PermissionRequest`                     | `item/commandExecution/requestApproval`                    | `session/request_permission`                        |
| `headless`              | `claude -p`                                  | `codex exec`                                               | `grok -p`                                           |
| `readOnly`              | `--tools Read,Grep,Glob --strict-mcp-config` | `--sandbox read-only`, tắt từng MCP server                 | `--tools read_file,grep,list_dir --deny MCPTool(*)` |
| `cost`                  | Có báo USD                                   | Không báo                                                  | Có, khi máy chủ báo đủ                              |
| Sửa cấu hình người dùng | Hook, MCP                                    | MCP                                                        | MCP, `use_leader = true`                            |

**[Đã thử, Linux với model giả]**, trừ giá USD của Grok **[Tài liệu]** và việc nối MCP của Parley vào Grok **[Giả định]**. macOS và Windows chưa thử.

Giao diện và hub chỉ hỏi `capabilities`. Công cụ thiếu khả năng nào thì phần tương ứng không hiện, không phải hiện rồi báo lỗi.

## 8. Truy cập từ thiết bị khác

```mermaid
flowchart LR
  P[Điện thoại] -->|HTTPS, qua VPN| T[Tailscale Serve hoặc reverse proxy]
  T -->|127.0.0.1:8792| G[gateway]
  G --> H[(Hub)]
  L[Trình duyệt tại máy] -->|127.0.0.1:8790| W[local]
  W --> H
```

- `gateway/` chạy trên máy giữ tin nhắn, mặc định tắt. Phải khai địa chỉ công khai trước; `Host` và `Origin` chỉ nhận đúng địa chỉ đó.
- Mã ghép dùng một lần, hết hạn sau 10 phút, sai 5 lần thì hủy. Trong QR, mã nằm sau dấu `#` nên không lọt vào log của proxy.
- Token 256 bit, cookie `Secure`, `HttpOnly`, `SameSite=Strict`. Hub chỉ lưu bản băm. Gỡ thiết bị thì đóng luôn kết nối đang mở.
- Gateway không có hook, MCP hay lệnh `manage`. Nó không biết token của `local/`.

## 9. Lệnh và cấu hình

| Lệnh                                                    | Việc                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------- |
| `parley`, `parley stop`, `parley disconnect`            | Như hiện nay                                                        |
| `parley hub`                                            | Chạy riêng phần giữ tin nhắn. Nhóm chưa có máy nào thì in ra mã mời |
| `parley hub invite`                                     | Tạo mã mời mới                                                      |
| `parley hub backup [file]`, `parley hub restore <file>` | Sao lưu, chuyển hub                                                 |
| `parley doctor`                                         | Kiểm tra cổng, tường lửa, công cụ, phiên bản. Không in bí mật       |

Docker: chạy bằng tài khoản thường, dữ liệu ở volume `/data`, mở `8791/tcp`. Tự sao lưu mỗi ngày, giữ 7 bản.
Trong container, máy khác không tự tìm thấy hub qua UDP, nên luôn nối bằng địa chỉ và mã mời.

## 10. Việc theo từng mốc

Mỗi dòng là một hoặc vài commit tự chạy được.

| Mốc    | Việc                                                                                                                                                                                                                                                           | Test phải có                                                                                                                        |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **M0** | Bộ thử `scripts/probe/` cho từng công cụ; ghi kết quả vào tài liệu 02                                                                                                                                                                                          | Chạy lại được bằng một lệnh                                                                                                         |
| **M1** | 1. Linter, formatter, CI · 2. `protocol/schema`, `contract` · 3. Migration và sao lưu · 4. Tách `policy`, `repos`, `services` · 5. Quyền theo nơi gọi · 6. `events` và `cause_id` · 7. Outbox · 8. `adapter`, `registry` · 9. Trang Nhật ký, quyền ở trang Máy | File 0.2 thật nâng cấp đúng; mọi lệnh bị từ chối khi thiếu quyền; tắt tiến trình giữa chừng không mất, không trùng                  |
| **M2** | 1. `parley hub` · 2. Mã mời · 3. Sao lưu, khôi phục · 4. Dockerfile · 5. Màn hình chọn nơi giữ tin · 6. `parley doctor`                                                                                                                                        | Chuyển hub rồi nối lại; mã dùng lại, hết hạn, thử sai nhiều lần                                                                     |
| **M3** | 1. Bộ test hợp đồng · 2. Claude, Codex theo hợp đồng · 3. Grok · 4. Hướng dẫn viết adapter                                                                                                                                                                     | Cả ba qua cùng một bộ test                                                                                                          |
| **M4** | 1. `runs`, chọn cửa sổ hay chạy ngầm · 2. Runner, dừng, quá giờ · 3. Trần USD · 4. Giao diện                                                                                                                                                                   | Chỉ đọc không ghi được file; dừng không để lại tiến trình con; chạm trần thì dừng                                                   |
| **M5** | 1. Luật: trạng thái, trần, chống vòng · 2. `tasks`, `delegations` · 3. Ba tool MCP và lời nhắn giao việc · 4. Ghi git theo lượt · 5. Trang Công việc · 6. Diễn biến, tìm kiếm, xuất file                                                                       | Mọi chuyển trạng thái; vòng tròn và quá hai tầng bị chặn; việc con ăn chung trần; tìm ngược từ commit; `events` không sửa, xóa được |
| **M6** | 1. Giữ yêu cầu ở máy · 2. `approvals` ở hub · 3. Bật tại máy · 4. Giao diện và sáu trạng thái · 5. Rà soát bảo mật                                                                                                                                             | Thiếu quyền, quá hạn, sai `digest`, quyết định hai lần, máy chưa bật, agent tự gọi: đều bị từ chối                                  |
| **M7** | 1. `gateway/` · 2. Ghép thiết bị · 3. Quyền và gỡ · 4. Màn hình điện thoại · 5. Cài lên màn hình chính                                                                                                                                                         | Sai `Host`, `Origin`; thử mã liên tục; gỡ khi đang mở; năm luồng ở 390px                                                            |
| **M8** | 1. Giấy phép, tài liệu cộng đồng, README tiếng Anh · 2. Quy trình phát hành · 3. Rà soát bảo mật toàn bộ                                                                                                                                                       | Cài từ gói đã đóng trên ba hệ điều hành                                                                                             |

**Chuẩn cho mọi mốc:** kiểm tra kiểu và linter sạch; không thêm `any` ngoài biên; lỗi mới đều có mã và lời nhắn nói phải làm gì; tài liệu cập nhật cùng commit;
không đổi hành vi cũ mà không ghi trong [quyết định](09-quyet-dinh.md).
