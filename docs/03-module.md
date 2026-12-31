# 03. Module

## Cây thư mục

```
src/
  cli.ts            Đọc lệnh, khởi động. Không có logic
  core/             Kiểu dữ liệu và luật thuần: giới hạn, chọn phiên, trạng thái tin
  protocol/         Định dạng tin giữa các máy, kiểm tra dữ liệu vào, số phiên bản
  hub/              Lưu trữ (SQLite), giao tin, sự kiện
  node/             Tìm máy, kết nối, theo dõi phiên, hàng đợi gửi
  adapters/
    claude/         Hook, cài và gỡ, giao tin
    codex/          Queue, cài và gỡ, giao tin
    headless/       Chạy ngầm CLI bất kỳ
  local/            HTTP trên 127.0.0.1: web, MCP, hook
  platform/         Khác biệt giữa macOS, Windows, Linux
web/                Giao diện (Vite + React)
test/
```

## Ai được gọi ai

```mermaid
flowchart TD
  cli --> node & hub & local
  local --> node
  node --> protocol & adapters & platform
  hub --> protocol & core
  adapters --> core & platform
  protocol --> core
```

- `core` không đọc file, không gọi mạng, không đọc đồng hồ. Thời gian được truyền vào.
- `hub` và `node` **không import nhau**. Trên máy chủ, chúng vẫn nói chuyện qua `protocol`, nên một máy và nhiều máy chạy cùng đường code.
- `adapters` không biết hub tồn tại.
- `web` chỉ gọi `local`.
- Chỉ `platform` được hỏi đang chạy hệ điều hành nào.

Kiểm tra tự động bằng luật import trong CI.

## Hợp đồng của adapter

```ts
interface Adapter {
  readonly tool: 'claude' | 'codex' | 'headless';

  /** Công cụ có trên máy không, và Parley đã nối vào chưa. */
  detect(): Promise<{ installed: boolean; version?: string; connected: boolean }>;

  /** Danh sách thay đổi để người dùng xem trước. Không ghi gì. */
  plan(): Promise<ConfigChange[]>;
  install(changes: ConfigChange[]): Promise<void>;
  uninstall(): Promise<void>;

  /** Báo phiên mở, đóng, bận, rảnh. */
  watch(onChange: (session: SessionState) => void, signal: AbortSignal): void;

  /** Đưa tin vào phiên đang rảnh. Trả về khi phiên đã nhận, không chờ câu trả lời. */
  deliver(sessionId: string, message: Delivery, signal: AbortSignal): Promise<void>;
}
```

Thêm một công cụ mới là viết một adapter và cho nó qua bộ test chung, không sửa hub hay web.

## Từ code hiện tại

| v0.1 | Đi đâu |
|---|---|
| `store.ts` | Tách: luật giới hạn sang `core/`, SQL sang `hub/` |
| `hub.ts` | `hub/` và `local/` |
| `bridge.ts` | Phần mượn và gia hạn tin sang `node/` |
| `adapters.ts` | `adapters/headless/` và `platform/` (tìm lệnh trên Windows) |
| `mcp.ts` | `local/` |
| `web/index.html` | Thay bằng ứng dụng mới |
| Test | Giữ, chuyển theo module |
