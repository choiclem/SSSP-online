# SSSP Generator

Site Specific Safety Plan을 웹 화면에서 작성하고, 브라우저 인쇄(PDF로 저장)로 PDF 한 파일을 만드는 앱.

- 화면: `web/` 폴더 (GitHub Pages로 배포, 서버 없음)
- 데이터와 로그인: Supabase (PM, 테크니션, JSA, 서명, 회사 설정, 계정)
- PDF: 미리보기에 보이는 A4 페이지를 브라우저가 그대로 인쇄 (세로/가로 페이지 섞여도 그대로)

## 사용

- **로그인**: 이메일 + 비밀번호(6자 이상). **Sign up**으로 바로 가입, 새로 가입한 사람은 일반 사용자
  - **Forgot password?**: 이메일을 넣으면 관리자 페이지에 재설정 요청이 뜨고, 관리자가 새 비밀번호를 정해서 알려줌
  - 로그인 후 왼쪽 위 **Change password**로 직접 변경
- **관리자 페이지** (관리자만, 왼쪽 위 **Admin**): 비밀번호 재설정 요청, 사용자 목록, 비밀번호 설정, 관리자/일반 전환, 삭제, 사용자 추가, 사람별 **PDFs** 횟수 (Create PDF를 누른 횟수. 이미 만든 Supabase에는 `supabase/pdf-count.sql`을 한 번 실행), 계정별 **PM** 연결 (아래)
- **PM 계정**: Admin의 Users 표 **PM** 칸에서 로그인 계정을 PM과 연결 (목록에 없으면 **+ New PM…**). 연결된 계정은 새 SSSP가 그 PM 이름으로 시작해서 전화번호와 서명이 자동으로 들어감. 이미 만든 Supabase에는 `supabase/pm-link.sql`을 한 번 실행
- **스케줄러** (PM 계정만, 위쪽 **Scheduler** 링크): https://choiclem.github.io/Portal/ (저장소 choiclem/Portal). 스케줄은 PM마다 따로 저장되고 본인만 봄 (관리자도 못 봄). 공휴일과 Business Central 링크는 Admin의 **Scheduler settings**에서 바꿈. 스케줄러의 Create SSSP에 견적서 PDF를 끌어다 놓으면 새 SSSP가 열리면서 그 견적서를 바로 읽음 (?quote=, 파일은 이 브라우저의 IndexedDB로 넘어오고 읽은 뒤 지움). 프로젝트 팝업의 SSSP 버튼에 놓으면 ?from=&quote= 로 열려서 그 프로젝트로 채운 뒤 견적서를 읽음 (프로젝트 이름은 스케줄러 것 유지, 묻지 않음). PM이 만든 SSSP는 프로젝트에서 열지 않았어도 Create PDF 때 스케줄러에 알림 (프로젝트, Client, Contractor Representative, Workplace): 스케줄러가 PRO 번호나 이름으로 프로젝트를 찾거나 어느 프로젝트인지 물어봄
- 왼쪽: 입력 메뉴 (Project → Prepared by → Technicians → JSA → Commitment → Emergency)
- 오른쪽: 실제 페이지 미리보기. 바뀐 페이지만 다시 그리고 주황 테두리로 잠깐 표시
- **페이지에서 바로 수정**: 글자 위에 마우스를 올리면 주황 박스, 클릭하면 그 자리에서 수정 (Enter 저장, Esc 취소, 여러 줄은 Ctrl+Enter). Yes/No·체크박스·Daily/Weekly/Monthly는 클릭하면 바로 바뀜
  - JSA 내용과 Training Register의 테크니션 정보도 클릭해서 수정 가능. 이 값들은 Supabase에 저장되어 앞으로 만드는 모든 SSSP에 반영됨
  - 서명 자리를 클릭하면 서명 창이 열림
- **서명**: PM 카드나 테크니션의 **Sign** → 마우스/펜/손가락으로 서명 → **Save signature**. 다음부터 자동으로 들어감. 서명 이미지(PNG/JPG)는 **Upload** 버튼이나 서명 창의 **Upload an image instead**로 올려도 됨 (PM, 테크니션 모두)
- **Attach quotation PDF**: 견적서 PDF를 고르거나 왼쪽 패널에 끌어다 놓으면 Client, Project, Workplace, Contractor Representative, Scope of works를 채움 (PDF는 브라우저에서만 읽고 어디에도 올리지 않음)
- **Contractor Representative**: 비워 두면 안 됨. 보통 현장의 site manager 이름. 견적서를 붙이면 견적서의 Attention 이름이 먼저 들어가니, site manager가 다르면 바꿀 것
- **Scope of works** 줄 규칙: 첫 줄이 제목 (`Fire Sprinkler System:`처럼 `:`로 끝나게), 한 줄 = 항목 하나, `:`로 끝나면 소제목, `- `로 시작하면 하위 항목. 견적서를 붙이면 견적서의 제목이 첫 줄로 들어감. 견적서의 표준 문구 줄(Automatic Fire Sprinkler System to NZS4541, As-Built drawings, Producer statements, Test & commission, 'As Near as Reasonably Practical' 문장, Certificate of Completion, 12 Months Warranty)은 빼고 들어감 (목록: `web/import/quote.js`의 STANDARD_LINES)
- **PM**: 처음엔 비어 있음. 저장된 PM은 **+ 이름** 버튼으로 넣고, 한 명 더는 **+ Add** (빼려면 **Delete**). 추가한 PM마다 서명 칸이 하나씩 생김. 저장된 PM과 이름이 같으면 전화번호와 서명이 자동으로 들어감
- **Technicians → Manage**: 모든 테크니션을 표 하나에서 엑셀처럼 수정·추가(**+ Add row**)·제거(**×**). 서명도 표에서 바로. **Save changes**를 눌러야 저장, 만료된 날짜는 빨간색
- **JSA 추가/삭제**: **+ Add JSA** 또는 Word(.docx) 파일을 끌어다 놓기 (원본 .docx도 Supabase에 보관). **×**는 목록에서 숨김 (Supabase의 `jsas.deleted_at`을 비우면 되살아남)
- **Sprinkler / Fire alarm**: 테크니션과 JSA마다 Trade(Sprinkler, Fire alarm, Both)를 정함. 각 JSA에는 Trade가 맞는 테크니션만 들어감 (Both 테크니션은 모든 JSA, Both JSA에는 모든 테크니션). 기존 테크니션은 Sprinkler로 시작, JSA는 이름에 alarm이 있으면 Fire alarm. 두 Manage 창의 Trade 칸에서 바꿈
- **JSA → Manage**: 전체 JSA를 표로 보고 이름·Heading·Task 수정, 추가, 제거, 원본 Word 내려받기 (온라인에서 올린 JSA만). 추가는 바로 저장, 나머지는 **Save changes**. 제거한 테크니션도 `technicians.deleted_at`을 비우면 되살아남
- **Create PDF**: 인쇄 창에서 프린터를 **PDF로 저장(Save as PDF)** 으로 고르고 저장. 파일 이름은 `SSSP - <Project>`로 제안됨
- 앱을 열 때마다 새 SSSP로 시작. 작업 중 새로 시작은 **+ New**

## 처음 설정 (한 번만)

1. **Supabase**: SQL Editor에서 `supabase/schema.sql` 실행. 실행 전에 `admin@example.com`을 관리자 이메일로 바꿀 것 (그 이메일로 가입하면 관리자)
2. Supabase **Authentication → Sign In / Providers → Email**에서 **Confirm email** 끄기 (가입하면 바로 로그인)
3. `web/config.js`에 Supabase 프로젝트 URL과 **publishable** 키. publishable 키는 공개용이라 올려도 됨.
   **service_role(secret) 키는 절대 넣지 말 것**
4. 회사 설정(`settings` 표의 `data`): 회사 정보, H&S Manager, 문서번호, 기본 문구, `policyImage`(H&S Policy 페이지 이미지, 서명이 있어서 공개 파일로 두지 않음)

## 배포 (GitHub Pages)

`main`에 올리면 `.github/workflows/pages.yml`이 `web/` 폴더를 GitHub Pages로 배포함.
처음 한 번 저장소 **Settings → Pages → Source**를 **GitHub Actions**로 설정.

## PC에서 테스트

```powershell
node scripts/serve-web.js
```

http://127.0.0.1:3220 을 연다 (데이터는 같은 Supabase 사용).

## 파일

| 경로 | 내용 |
| --- | --- |
| `web/index.html`, `web/app.js` | 메인 화면 |
| `web/login.*`, `web/admin.*` | 로그인, 관리자 페이지 |
| `web/db.js` | Supabase 읽기/저장, 로그인 |
| `web/render/` | SSSP·JSA 문서 내용과 스타일 |
| `web/pages.js`, `web/pages.css`, `web/frame.html` | A4 페이지 나누기, 머리글/바닥글, 인쇄 |
| `web/import/` | 견적서 PDF, JSA Word 읽기 (브라우저) |
| `web/vendor/` | pdf.js, JSZip |
| `supabase/schema.sql` | 표, 권한 규칙, 관리자 기능 |

## 예전 로컬 버전 (선택)

`npm install` → `npm start` → http://localhost:3210. 데이터는 `data/` 폴더의 파일, PDF는 PC의 Chrome으로 만듦.
`scripts/make-seed-sql.js`는 `data/`의 내용을 Supabase로 한 번 옮길 때 쓴 스크립트 (결과 파일에는 개인 정보가 있어서 저장소에 올리지 않음).
