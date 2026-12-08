# BFit Member và BANA Beta

## Trạng thái tiếp quản

Nhánh `bana-beta` ở `9b93ee8` có cùng nội dung với `main` ở `7df6886` khi bắt đầu tiếp quản. Cây làm việc sạch. Các commit `7b3bc8f`, `d0e9a0c` và `9b93ee8` đã có hồ sơ thể chất, check-in theo tuần, ảnh riêng tư, Admin, quản lý chương trình, đăng nhập username và bộ migration tự động. Cả sáu kịch bản trình duyệt của bản gốc chạy thành công sau khi cài Chromium đúng phiên bản.

Vercel ghi nhận `7df6886` là bản Production đang phục vụ tên miền chính. Trình truy vấn Neon yêu cầu xác thực MFA để đọc sổ migration và kiểm tra tài khoản đã seed. Các thay đổi trong đợt tiếp quản được thử nghiệm trên database cô lập. [Deployment đang chạy](https://vercel.com/tranbahieus-projects/bfitmenber/BHewGNgrxCzRPzZLutkwpgt5HJC5)

## Kiến trúc vận hành

| Phần | Cách vận hành |
| --- | --- |
| Member | Hồ sơ, tiến trình, TimeLife và Program dùng cùng dữ liệu theo tài khoản. Cân nặng hiện tại và lịch sử tuần được lưu cùng lần cập nhật. Tuần check-in bắt đầu thứ Hai theo `Asia/Ho_Chi_Minh`. |
| Photos | Neon PostgreSQL lưu JPEG trong bảng riêng tư. Server kiểm tra quyền trước khi đọc bytes và yêu cầu liên kết ký trong 5 phút. Admin cần quyền với thành viên và sự đồng ý của thành viên. |
| Admin | `/admin/login` dùng phiên riêng, mật khẩu scrypt và TOTP một lần. Super admin quản trị toàn bộ. Coach chỉ làm việc với thành viên được phân công. Hội thoại và bộ nhớ riêng của Member nằm ngoài dữ liệu trả về cho Admin. |
| BANA | Bộ lập lịch và kiểm tra ràng buộc nội bộ dùng hồ sơ, tiến độ, năng lượng, giấc ngủ, lịch công việc, thiết bị và các giới hạn đã lưu. HYBRID là mặc định. AUTO và MANUAL giữ các ràng buộc an toàn. |
| Kiểm soát thay đổi | Revision của tài khoản dùng cho cập nhật đồng thời. Cùng transaction lưu lịch, phiên bản, nhật ký và chỉ mục Admin. Bản đề xuất cũ cần tạo lại nếu lịch hoặc hồ sơ liên quan đã đổi. |

## Thay đổi sau tiếp quản

- [`lib/coach.ts`](lib/coach.ts), [`lib/program-governance.ts`](lib/program-governance.ts), [`app/api/admin/members/[id]/route.ts`](app/api/admin/members/%5Bid%5D/route.ts) và [`components/admin/member-console.tsx`](components/admin/member-console.tsx) kiểm tra xung đột qua nửa đêm, lưu baseline tuần của buổi tập được Admin thêm, xác minh đề xuất trước khi duyệt, kiểm tra lại lịch khi khôi phục và giữ các hoạt động đã hoàn thành. Admin có thể đặt nhịp nhẹ hơn hoặc tạm dừng vận động.
- [`lib/member-actions.ts`](lib/member-actions.ts), [`lib/work-block.ts`](lib/work-block.ts), [`lib/onboarding.ts`](lib/onboarding.ts), [`lib/wellness.ts`](lib/wellness.ts), [`lib/server/life-service.ts`](lib/server/life-service.ts), [`lib/server/member-program.ts`](lib/server/member-program.ts), [`lib/server/weekly-adaptation.ts`](lib/server/weekly-adaptation.ts), [`app/api/member/route.ts`](app/api/member/route.ts) và [`app/api/bana/route.ts`](app/api/bana/route.ts) áp dụng khóa ở các luồng tạo tuần, nhập việc, xác nhận và hoàn tác. Check-in ưu tiên phục hồi được truyền vào chính bản xem trước cho Admin.
- [`lib/server/body-photos.ts`](lib/server/body-photos.ts), [`app/api/body/route.ts`](app/api/body/route.ts) và [`app/api/body/photo/route.ts`](app/api/body/photo/route.ts) giới hạn tải lên, giải mã rồi mã hóa JPEG trên server, bỏ metadata và bytes thừa, kiểm soát tần suất đọc và ghi ảnh cùng nhật ký.
- [`lib/server/accounts.ts`](lib/server/accounts.ts) và [`lib/server/admin-service.ts`](lib/server/admin-service.ts) lưu phiên bản cho thay đổi thực chất về lịch, kể cả khi Member hoặc BANA thực hiện. Chỉ ảnh chụp trạng thái chương trình được ghi vào phiên bản. Thao tác đánh dấu hoàn tất không tạo phiên bản mới.
- [`lib/server/account-storage.ts`](lib/server/account-storage.ts), [`scripts/migrate-postgres.mjs`](scripts/migrate-postgres.mjs) và [`scripts/seed-accounts.mts`](scripts/seed-accounts.mts) trả lỗi bảo trì khi schema chưa sẵn sàng, bỏ qua migration đã ghi sổ, chặn seed test ở Production và giữ nguyên tài khoản Member đang dùng username trùng.
- Bộ kiểm thử được cập nhật ở [`tests/body-admin.test.ts`](tests/body-admin.test.ts), [`tests/admin-e2e.ts`](tests/admin-e2e.ts) và [`tests/accounts-e2e.ts`](tests/accounts-e2e.ts). Dependency `sharp` được khai báo trực tiếp trong `package.json` và `package-lock.json`.

## Database và migration

| Migration | Nội dung |
| --- | --- |
| `001_member_postgres.sql` | Tài khoản, phiên hoạt động và biên nhận chống xử lý lặp. |
| `002_password_resets.sql` | Mã đặt lại mật khẩu một lần có thời hạn. |
| `003_body_admin.sql` | Ảnh, khoá tài khoản, chỉ mục Member, Admin và phân công, lịch sử chương trình và nhật ký. |
| `004_accounts.sql` | Username và cờ tài khoản thử nghiệm. |
| `005_migration_ledger.sql` | Sổ migration PostgreSQL theo tên file. |

Các migration hiện có là cộng thêm. Đợt tiếp quản dùng lại schema đó. Lệnh `npm run db:migrate` dùng advisory lock chung với ứng dụng và chỉ chạy các file còn thiếu. Migration thất bại sẽ rollback transaction. Để quay lui ứng dụng sau khi triển khai, chọn bản Vercel hợp lệ trước đó và giữ schema cộng thêm.

## Chạy local và tạo tài khoản

Yêu cầu Node.js 22.13 trở lên. Local dùng SQLite trong `.bfit` khi không cấu hình PostgreSQL. Dùng `BFIT_DATA_DIR` riêng hoặc một database Preview riêng cho dữ liệu thử nghiệm.

```powershell
npm ci
npm run dev
```

Để seed super admin `tranbahieu`, đặt `ADMIN_INITIAL_PASSWORD` có ít nhất 12 ký tự vào biến môi trường của phiên terminal riêng và chạy `npm run db:seed`. Script hiển thị mã TOTP một lần trên máy đang thực thi. Thêm mã vào ứng dụng xác thực rồi đăng nhập tại `/admin/login`. Chỉ dùng `--reset-admin` khi chủ động thay mật khẩu và TOTP.

Để tạo thêm `test1` đến `test5`, đặt `BFIT_ENABLE_TEST_ACCOUNTS=1` ở cả môi trường seed và môi trường chạy app cô lập, sau đó chạy `npm run db:seed -- --test-accounts`. Có thể đặt `TEST_ACCOUNT_PASSWORD` từ môi trường lưu trữ bí mật của bản thử nghiệm. Khi deploy Preview, chỉ định database riêng trước khi seed.

## Vercel

1. Kiểm tra Node.js, database của Preview và tên miền. Trên Production hiện dùng Neon `DATABASE_URL`. Với lệnh CLI, chỉ định đích qua `BFIT_POSTGRES_URL`.
2. Chạy migration và kiểm tra sổ `bfit_member.schema_migrations` trên đúng database. Xác minh đăng nhập, ảnh riêng tư, khóa lịch và khôi phục trên Preview.
3. Cấu hình `BFIT_APP_ORIGIN` bằng origin HTTPS của môi trường tương ứng. Chức năng gửi thư cần `BFIT_RESET_MAIL_KEY` và `BFIT_RESET_MAIL_FROM` đã xác minh. Nếu chưa có dịch vụ gửi, Admin có thể chuyển liên kết dùng một lần qua kênh riêng.
4. Tạo super admin từ terminal đáng tin cậy trỏ đúng database. Lưu biến mật khẩu khởi tạo và secret MFA trong nơi lưu trữ bí mật của người quản trị. `BFIT_MEDIA_SECRET` là tùy chọn. Khi để trống, ứng dụng lưu khóa ký ảnh dùng chung giữa các instance trong kho dữ liệu server.
5. Sau khi được duyệt, đưa bản đã kiểm thử lên nhánh Production của Vercel. Kiểm tra `/admin/login` và quyền truy cập bằng tài khoản đã cấp. [Tích hợp Git trên Vercel](https://vercel.com/docs/git)

## Kết quả kiểm thử

| Kiểm tra | Kết quả |
| --- | --- |
| `npm test` | 54/54 pass. Bao gồm BANA chạy theo ràng buộc, đề xuất cũ bị từ chối, khóa ngày và nhóm, kiểm tra lịch qua nửa đêm, cập nhật từ Admin đồng bộ vào Chương trình và kiểm tra ảnh JPEG. |
| `npm run test:e2e` | 6/6 pass trên bản build chạy SQLite và PostgreSQL qua PGlite. Bao gồm đăng nhập super admin bằng TOTP và năm Member, mời và kích hoạt tài khoản, onboarding, TimeLife, đổi lịch qua BANA, Body Tracking, cô lập quyền, sửa và khôi phục chương trình, responsive, lỗi kết nối và phục hồi. |
| Kiểm thử bổ sung Admin và Body Tracking | 2/2 pass trên cả hai database với so sánh ảnh hai tuần trên mobile. Lần chạy lại migration PostgreSQL ghi nhận `0 applied, 5 tracked`. |
| Lint, TypeScript và build | Cả ba pass. `npm audit --omit=dev` báo 0 lỗ hổng đã biết với dependency Production. |
| Kiểm tra công khai trên Production | Trang chủ trả 200. `/admin` chuyển qua `/admin/login`. API danh sách Member trả 401 khi chưa đăng nhập. |

## Phạm vi cần xác nhận trước thử nghiệm thật

- Tài khoản seed đã được thử bằng dữ liệu sinh riêng. `ADMIN_INITIAL_PASSWORD` chưa được cung cấp trong môi trường làm việc. Chưa xác nhận trạng thái `tranbahieu` trên Neon hoặc gửi mail thật qua Resend trong đợt này.
- BANA diễn giải lịch và điều chỉnh thói quen theo các quy tắc đã kiểm tra. Ghi chú tự do của người phụ trách là nội dung để đọc. Dùng các tùy chọn nhịp vận động, chế độ và khóa để đặt ràng buộc tự động.
- Cân nặng được dùng để nhận diện xu hướng và xem xét tiến độ. BANA không đổi mục tiêu cân nặng hoặc suy luận chỉ số từ ảnh. Khi hết thời gian hoặc xung đột, người dùng cần xác nhận lựa chọn khác.
- Tiếp theo là xác nhận Preview với database riêng, xác minh giao thư thật và theo dõi độ trễ khi số tuần check-in, ảnh và phiên bản tăng.
