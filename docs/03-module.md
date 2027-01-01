# 03. Module

## Cây thư mục

```
src/
  cli.ts            Đọc lệnh, khởi động
  platform.ts       Khác biệt giữa macOS, Windows, Linux
  protocol/         Gọi qua lại giữa hai máy (rpc), mã hóa (secure)
  hub/              Lưu trữ và mọi giới hạn (store), giao tin (hub)
  node/             Cấu hình, tìm máy (discovery), kết nối và ghép máy (daemon)
  adapters/         claude, codex, nội dung đưa cho agent (prompt), cài và gỡ (install)
  local/            HTTP trên 127.0.0.1: web, MCP, hook
agent/              hook.cjs và mcp.cjs, chép sang ~/.parley/bin vì đường dẫn của npx không cố định
scripts/probe/      Thử các CLI thật với model giả
web/                Giao diện (React, Tailwind); web/ui là component của shadcn
```

## Nguyên tắc

- Trên máy giữ tin nhắn, node vẫn nói chuyện với hub qua `rpc`, nên một máy và nhiều máy chạy cùng đường code.
- Mọi SQL và mọi giới hạn nằm trong `hub/store.ts`. Đồng hồ được truyền vào để kiểm thử.
- `adapters` không biết hub tồn tại. `web` chỉ gọi `local`.
- `agent/*.cjs` không dùng thư viện nào, và lỗi gì cũng phải kết thúc êm.

## Hợp đồng của adapter

```ts
interface Adapter {
  onChange: () => void;                                  // danh sách phiên đã đổi
  onAnswer: (deliveryId: string, text: string) => void;  // lượt do tin này gây ra đã xong
  sessions(): Session[];
  deliver(d: Delivery): Promise<void>;                   // lỗi 'busy' nghĩa là chờ, không tính là thất bại
}
```

Thêm một công cụ mới: viết một adapter, và phần cài đặt.
