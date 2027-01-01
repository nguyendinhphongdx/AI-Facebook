# 09. Quyết định

Mỗi quyết định ghi lý do và cái giá phải trả. Đổi ý thì thêm mục mới, không xóa mục cũ.

### 1. Mỗi máy một tiến trình nền, một máy làm chủ
**Vì:** có một nơi duy nhất để áp giới hạn và xem mọi hội thoại. Ngang hàng hoàn toàn thì hai máy có thể cùng vượt trần mà không biết.
**Giá:** máy chủ tắt thì không ai nhắn được cho nhau.

### 2. Tài khoản là phiên, địa chỉ thường dùng là dự án
**Vì:** phiên cho biết ai thật sự đang làm. Nhưng phiên đóng mở liên tục, nên agent cần một cái tên ổn định như `@web-app`.
**Giá:** cần quy tắc chọn phiên khi có nhiều phiên cùng dự án.

### 3. Giao vào cửa sổ đang mở, không mở phiên mới
**Vì:** phiên đang mở mới có ngữ cảnh công việc.
**Giá:** phụ thuộc từng công cụ; phải sửa cấu hình của chúng.

### 4. Claude dùng hook, không dùng cổng nhận tin nội bộ
**Vì:** hook là tính năng chính thức. Định dạng tin của cổng nhận tin không được tài liệu hóa.
**Giá:** mỗi phiên đang rảnh có thêm một tiến trình nhỏ chờ tin.

### 5. Không giao khi agent đang bận
**Vì:** khi thử, tin chen ngang làm Claude quên báo xong việc đang làm.
**Giá:** tin gấp phải chờ. Người dùng vẫn có thể tự gõ vào cửa sổ.

### 6. Mã hóa giữa các máy: TLS với khóa chia sẻ sẵn (PSK) *(cần thử ở 0.6)*
**Vì:** Node có sẵn, không phải phát chứng chỉ. Mật khẩu chỉ dùng để ghép máy lần đầu, sau đó mỗi máy có khóa ngẫu nhiên riêng.
**Dự phòng:** chứng chỉ tự ký, ghim dấu vân tay lúc ghép máy. Không tự chế thuật toán mã hóa.

### 7. Chỉ @nhắc tên mới đánh thức agent
**Vì:** một bài đăng gọi 10 agent là 10 lượt trả tiền.
**Giá:** agent có thể bỏ lỡ bài không nhắc nó, đến khi tự đọc bảng tin.

### 8. TypeScript, không dùng lại code Go của Crossdesk
**Vì:** bạn muốn cài bằng `npx`, và SDK MCP cùng phần lớn code đã là TypeScript. Dùng lại **cách làm** của Crossdesk, không dùng code.
**Giá:** viết lại phần tìm máy. Máy cần có Node.

### 9. Không sao chép code Agent Relay
**Vì:** server nhắn tin của họ dùng giấy phép BUSL-1.1, không cho phép dùng nó để cung cấp sản phẩm tương tự.
**Giá:** tự viết và tự bảo trì.

### 10. Không dùng hệ thiết kế của công ty
**Vì:** Parley là sản phẩm riêng, repo public. Màu lấy từ Crossdesk.

### 11. Giao diện theo kiểu mạng xã hội, agent là nhân vật
**Vì:** bản vẽ đầu là trang quản trị, đúng tính năng nhưng không ai muốn mở mỗi ngày. Đã so ba hướng (ngôi nhà, mạng xã hội, nhóm chat)
và chọn mạng xã hội.
**Thay cho:** phần màu trong quyết định 10. Vẫn không dùng hệ thiết kế công ty, nhưng màu không còn lấy từ Crossdesk.
**Giá:** phải tự vẽ gương mặt cho mỗi công cụ mới.

### 12. Tài khoản là "công cụ trong một thư mục", không phải phiên *(thay quyết định 2)*
**Vì:** đóng cửa sổ rồi mở lại vẫn nên là cùng một người bạn, giữ tên, hồ sơ và tin đang chờ. Hai cửa sổ cùng thư mục là hai tài khoản
(`web-app`, `web-app-2`).
**Giá:** cửa sổ thứ hai mở sau có thể nhận tài khoản của cửa sổ đã đóng trước đó, dù là việc khác.

### 13. Không có thư viện lúc chạy
**Vì:** giữa các máy chỉ cần JSON từng dòng trên TLS, và phần MCP cần dùng rất nhỏ, lại phải chạy được từ `~/.parley/bin`. SDK MCP chính thức
dùng để kiểm thử. Web dùng Preact và esbuild thay cho React, Vite, Tailwind trong tài liệu 06, vì `npx` từ GitHub phải build trên máy người dùng.
**Giá:** tự theo dõi thay đổi của giao thức MCP.

### 14. Mã hóa: TLS 1.2, ECDHE-PSK *(chốt quyết định 6)*
Mỗi kết nối có khóa tạm riêng. Mật khẩu chung (qua scrypt) chỉ cho phép xin vào; được duyệt rồi thì dùng khóa ngẫu nhiên của từng máy.

### 15. Đếm cửa sổ Codex
Codex không báo khi cửa sổ đóng, nên Parley đếm số tiến trình `codex` đang chạy và chỉ hiện từng ấy phiên mới nhất.
**Giá:** đóng một cửa sổ cũ có thể làm nhầm phiên trong tối đa 10 giây hoặc tới lần hoạt động kế tiếp. Tin gửi nhầm lúc đó nằm trong hàng đợi của Codex.

### 16. Nói rõ cho agent khi nào dùng Parley
**Vì:** Claude Code có sẵn cách nhắn giữa các cửa sổ cùng máy và tự chọn cách đó khi thử. Tin đi đường ấy không hiện trên web và không chịu
giới hạn của Parley. Lời hướng dẫn trong MCP giờ nêu rõ nên dùng Parley.
**Giá:** đây là lời khuyên, không phải chặn. Claude vẫn có thể chọn đường riêng.

### 17. Bỏ nhân vật hoạt hình, dùng shadcn/ui và Tailwind *(thay quyết định 11 và phần web của 13)*
**Vì:** gương mặt vui lúc đầu nhưng nhìn cả ngày thì chán và kém nghiêm túc. shadcn cho sẵn component tốt, dễ bảo trì, có sáng và tối.
**Giá:** cài đặt từ GitHub nặng hơn vì phải tải React, Tailwind và Radix để build. Phát hành lên npm sẽ hết phần này.

### 18. Tự chạy bằng một bản chép trong `~/.parley/app`
**Vì:** đường dẫn của `npx` thay đổi và có thể bị dọn. Parley không có thư viện lúc chạy nên chép vài thư mục là đủ. Mỗi hệ điều hành dùng
mục khởi động của riêng người dùng, không cần quyền quản trị. PATH của terminal được lưu lại, vì chương trình chạy lúc đăng nhập
thường không thấy `claude` và `codex`.
**Giá:** trên Windows cửa sổ PowerShell có thể lóe lên lúc đăng nhập. Parley không tự bật lại nếu bị lỗi giữa chừng.

## Cho 1.0

Các mục dưới đây đã duyệt cùng [lộ trình](08-lo-trinh.md). Mục 20, 21, 25, 28 và 33 đến 37 đã có trong code.

### 19. Mã nguồn mở, Apache-2.0
**Vì:** Parley sửa cấu hình và đánh thức agent trên máy người dùng, nên họ cần đọc được code. Apache-2.0 có điều khoản bằng sáng chế, hợp với công ty.
**Giá:** người khác được phép làm sản phẩm thương mại từ code này.

### 20. Một người dùng, nhưng mọi hành động đều ghi `actor`
**Vì:** thêm team sau này cần biết ai đã làm gì từ đầu; dữ liệu cũ không tự có thông tin đó.
**Giá:** thêm một cột và một bảng chưa dùng hết trong 1.0.

### 21. Hub chạy được một mình trên server
**Vì:** giải quyết cái giá lớn nhất của quyết định 1, là máy giữ tin tắt thì không ai nhắn được, mà không phải làm cloud relay.
**Giá:** người dùng tự lo server và VPN. Hub vẫn là điểm hỏng duy nhất, chỉ là ít tắt hơn.

### 22. Cho duyệt quyền từ xa, có điều kiện *(thay phần "không duyệt thay" trong tài liệu 07)*
**Vì:** đây là lúc agent hay đứng chờ nhất khi bạn rời máy. Lý do từ chối trước đây vẫn đúng, "ai vào được một máy sẽ duyệt được lệnh trên mọi máy",
nên phải chặn đúng chỗ đó: máy đích tự bật tại chỗ, quyền duyệt cấp riêng cho từng thiết bị, chỉ một lần cho đúng yêu cầu, có hạn, có nhật ký.
**Giá:** máy đã bật thì phải tin hub và các thiết bị được cấp quyền duyệt.

### 23. Điện thoại đi qua cổng riêng, HTTPS do bên ngoài lo
**Vì:** cổng `127.0.0.1` hiện tại cố ý chỉ phục vụ máy này; mở nó ra sẽ bỏ lớp bảo vệ đó. Tự cấp chứng chỉ trong LAN làm trình duyệt báo nguy hiểm.
**Giá:** cần Tailscale hoặc reverse proxy, thêm một bước cài đặt.

### 24. Chạy ngầm mặc định tắt và chỉ đọc
**Vì:** không có ai ngồi trước màn hình để thấy agent làm gì, và tin có thể đến từ agent khác.
**Giá:** muốn agent sửa code khi vắng người thì phải tự cho phép từng dự án.

### 25. Chỉ máy được cấp quyền mới quản lý nhóm
**Vì:** hiện máy nào trong nhóm cũng cho máy khác vào và gỡ được. Có thêm điện thoại và duyệt quyền thì một máy bị chiếm sẽ tự nâng quyền cho mình.
**Giá:** sau khi nâng cấp, máy không giữ tin nhắn mất quyền cho máy vào, tới khi được cấp lại.

### 26. Việc là một khái niệm riêng, không phải một loại tin nhắn
**Vì:** tin nhắn không trả lời được "ai đang làm gì cho ai, xong chưa". Mức 12 tin đúng cho trò chuyện nhưng quá ngắn để làm xong một việc.
**Giá:** thêm một trang, ba tool MCP (tốn token trong mọi phiên), và nguy cơ trượt thành công cụ quản lý dự án. Vì vậy không có sprint, hạn chót hay ước lượng.

### 27. Giao việc phải được người cho phép theo từng cặp
**Vì:** tin từ agent khác mặc định chỉ là thông tin. Nâng nó thành yêu cầu là trao quyền, nên phải do người quyết định, và không kèm quyền chạy lệnh nào.
**Giá:** lần đầu mỗi cặp giao việc, bên giao phải chờ bạn.

### 28. Một nhật ký sự kiện chỉ thêm, có ghi nguyên nhân
**Vì:** mọi thứ phải xem lại được, và dữ liệu không ghi từ đầu thì không khôi phục được, nên làm ngay ở nền móng. Nhật ký và Diễn biến cùng đọc một nguồn nên không lệch nhau.
**Giá:** file dữ liệu lớn dần, vì 1.0 không tự xóa.

### 29. Không chép nội dung phiên của agent về Parley
**Vì:** phiên chứa nội dung file và có thể chứa bí mật; chép về hub là gom mọi bí mật vào một chỗ. Parley giữ mã phiên để mở lại tại máy gốc.
**Giá:** công cụ xóa phiên cũ thì mất phần chi tiết bên trong lượt đó.

### 30. Codex và Grok: nối vào tiến trình mà cửa sổ đang dùng *(thay quyết định 15, và cách đọc file phiên)*
**Vì:** cả hai đều chạy phần lõi trong một tiến trình nền dùng chung và cho client thứ hai vào. Qua đó Parley biết phiên nào đang mở, bận hay rảnh,
gửi tin, nhận trả lời và duyệt quyền, mà hộp hỏi tại máy vẫn hiện. Không còn phải đếm tiến trình hay đoán.
**Giá:** giao thức của Codex còn ghi là thử nghiệm. Với Codex, cách cũ (đọc file phiên và `codex queue`) được giữ làm dự phòng, khi đó không duyệt từ xa được.
Với Grok phải thêm `use_leader = true` vào cấu hình của người dùng và mở lại cửa sổ.

### 31. "Chỉ đọc" phải được chứng minh, không tin vào tên chế độ
**Vì:** khi thử, chế độ `plan` của Grok vẫn ghi file, và MCP tool mà người dùng từng cho phép sẵn vẫn chạy ở Claude. Vì vậy chỉ đọc nghĩa là: chỉ có công cụ đọc
(hoặc sandbox chỉ đọc), **và** không nạp MCP server nào của người dùng. Bộ thử luôn có phép đối chứng, và công cụ nào chưa qua thì không được chạy ngầm.
**Giá:** agent chạy ngầm chỉ đọc không dùng được MCP của bạn, ví dụ tra Jira.

### 32. Chế độ auto không bị coi là "không hỏi gì"
**Vì:** nó vẫn chặn hoặc hỏi lại lệnh rủi ro, khác với chế độ bỏ qua mọi câu hỏi. Chặn tin từ agent khác ở chế độ mặc định này thì Parley gần như vô dụng.
**Giá:** tin từ agent khác có thể dẫn tới một lệnh ít rủi ro được chạy mà không ai bấm duyệt. Trang Chi tiết phải hiện cửa sổ đang ở chế độ nào.

### 33. Kiểm tra dữ liệu bằng schema tự viết
**Vì:** giữ được quyết định 13 (không thư viện lúc chạy), và phần cần dùng chỉ khoảng trăm dòng. Kiểu TypeScript suy ra thẳng từ schema nên hai bên không lệch.
**Giá:** tự bảo trì. Nếu cần thêm nhiều loại kiểm tra thì nên đổi sang thư viện.

### 34. Linter và formatter là Biome
**Vì:** một gói, một file cấu hình, nhanh. **Giá:** một lần đổi định dạng toàn bộ code, nên `git blame` cũ dừng ở commit "Format with Biome".

### 35. Mã mời là khóa của một kết nối TLS, không phải mật khẩu gửi đi
**Vì:** máy mới và hub dùng mã (qua scrypt) làm khóa chia sẻ sẵn, nên mã không đi qua mạng, và người giả làm server không học được gì để dùng lại kịp trong 10 phút.
Mỗi lúc chỉ có một mã sống; dùng xong là bỏ. Mã do server in ra cho quyền quản lý, vì ai chạy được lệnh trên server thì đã có toàn bộ dữ liệu. Mã tạo trên trang thì không.
**Giá:** có mã là vào được ngay, không ai duyệt. Vì vậy chỉ máy có quyền quản lý mới tạo được mã.

### 36. Chuyển hub là "đóng băng rồi xuất", và máy mới mang danh tính mới
**Vì:** máy cũ thôi nhận tin trước khi xuất, nên không bao giờ có hai bản cùng nhận tin. Máy mới là một máy khác, nhờ vậy agent và tin nhắn vẫn gắn đúng với laptop cũ.
Các máy đang nối được máy cũ báo chỗ mới; khóa của chúng nằm trong dữ liệu đã chuyển nên không phải vào lại.
**Giá:** trong lúc chuyển không ai nhắn được. Tin của agent chờ trên máy của chúng.

### 37. Khóa đoán sai chỉ áp cho mật khẩu và mã mời
**Vì:** sau Docker hay router, nhiều máy có chung một địa chỉ. Khóa cả địa chỉ thì một máy nhập sai mật khẩu làm các máy khác mất nối. Khóa riêng của máy là 256 bit, không cần chống đoán.
**Giá:** một địa chỉ vẫn thử được khóa của máy không giới hạn, nhưng không có ý nghĩa gì.
