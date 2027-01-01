# 03. Module

## Cây thư mục

```
src/
  cli.ts            Đọc lệnh, rồi gọi commands/
  commands/         Mỗi lệnh một file: start, stop, hub, doctor
  platform.ts       Khác biệt giữa macOS, Windows, Linux
  protocol/         Điều mọi bên phải hiểu giống nhau
    model.ts        Kiểu dữ liệu chung
    schema.ts       Kiểm tra dữ liệu từ bên ngoài
    contract.ts     Mọi lệnh gửi lên hub: ai được gọi, với dữ liệu gì
    rpc.ts          Hỏi và trả lời hai chiều; secure.ts mã hóa
  storage/          SQLite, migration, ghi file riêng tư
  hub/
    hub.ts          Cửa vào duy nhất: kiểm lệnh, quyền, dữ liệu, rồi gọi service
    group.ts        Ghép các phần dưới đây; không biết gì về mạng
    policy/         Luật, là hàm thuần: giới hạn, quyền, đánh thức, đặt tên
    services/       Việc hub làm, mỗi việc trong một transaction
    repos/          Mọi SQL
    migrations/     Đánh số, chỉ đi tới
  node/             Mỗi máy đều có: kết nối và ghép máy (daemon), tìm máy, phần riêng của máy giữ tin nhắn (host), agent trên máy (agents), sổ bền (journal)
  adapters/
    adapter.ts      Hợp đồng của một công cụ
    registry.ts     Nơi duy nhất liệt kê công cụ
    claude/ codex/  Mỗi công cụ: windows (cửa sổ đang mở), install (cấu hình)
  local/            HTTP trên 127.0.0.1: server (cửa), page (lệnh của trang)
agent/              hook.cjs và mcp.cjs, chép sang ~/.parley/bin vì đường dẫn của npx không cố định
scripts/probe/      Thử các CLI thật với model giả
web/                Giao diện (React, Tailwind); web/ui là component của shadcn
```

## Nguyên tắc

- **Chiều phụ thuộc:** `protocol` và `storage` không biết ai. `hub` không biết `node` hay `adapters`. `adapters` không biết hub tồn tại. `web` chỉ gọi `local`, và chỉ mượn kiểu từ `src`.
- Trên máy giữ tin nhắn, node vẫn nói chuyện với hub qua `rpc`, nên một máy và nhiều máy chạy cùng đường code.
- SQL chỉ nằm trong `repos`, luật chỉ nằm trong `policy`. Đồng hồ được truyền vào để kiểm thử.
- Dữ liệu từ ngoài kiểm một lần bằng `schema` ở cửa vào. JSON do công cụ khác quyết định mang kiểu `Foreign`, chỉ có trong `adapters`.
- `agent/*.cjs` không dùng thư viện nào, và lỗi gì cũng phải kết thúc êm.

## Thêm một lệnh

Khai báo trong `protocol/contract.ts` kèm quyền và schema, rồi viết phần xử lý trong `hub/hub.ts`. Thiếu một trong hai thì không biên dịch được.
`test/contract.test.ts` tự thử lệnh mới với một máy không có quyền.

## Thêm một công cụ

Tạo thư mục trong `adapters/` theo `ToolAdapter`, thêm một dòng vào `registry.ts` và tên hiển thị trong `protocol/model.ts`.
