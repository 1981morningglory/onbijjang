# 인수인계: 벡터 변환 도구 (`src/tools/vector`)

> Claude Code 에서 이어서 작업할 때 이 문서부터 읽는다. 작성: 2026-12-04, PR #92 (`claude/vector-tool` 브랜치).

## 1. 배경과 결정 사항

- 출발점: 유튜브 쇼츠에서 본 **openvector**(github.com/Microck/openvector, 이미지 → SVG 벡터 변환 앱)를 온비짱에 넣고 싶다는 요청.
- 검토한 세 가지 방법과 결정
  1. 관리자 화면의 '새 앱(링크) 추가'로 openvector.app/editor 연결 → **새 탭에서 바깥 사이트로 열리는 방식**이라 채택하지 않음.
  2. **온비짱 자체 도구로 새로 만들기 → 채택.** 온비짱 화면 안에서 다른 도구처럼 동작.
  3. openvector 패키지를 그대로 넣기 → 채택하지 않음. 라이선스가 **AGPL-3.0** 이라 온비짱 규약(`docs/TOOL_CONTRACT.md`: MIT·Apache·BSD·ISC 만)에 어긋나고, npm 패키지(64MB)는 서버용이라 "파일은 브라우저 안에서만 처리" 원칙과도 맞지 않음.
- 그래서 **openvector 코드는 한 줄도 가져오지 않았다.** 방식(색 줄이기 → 영역 정리 → 외곽선 → 곡선)만 참고해 새로 작성. 앞으로도 openvector 소스를 복사해 넣지 말 것(AGPL 이 따라옴).
- 새 npm 패키지 없음. PDF 는 이미 있는 `pdf-lib` 사용.

## 2. 현재 상태

- 브랜치 `claude/vector-tool`, PR #92 열림(아직 merge 안 함). merge 하면 Railway 가 자동 배포.
- `tsc --noEmit` 통과, `vitest` 전체 1033개 통과(이 도구 테스트 15개), `vite build` 통과.
- 헤드리스 크롬(Playwright)으로 끝까지 확인: 파일 넣기 → 변환 → SVG·PDF·EPS·PNG 저장 → 배경색 빼기, 콘솔 오류 없음, 375px 폭 가로 스크롤 없음.
- 확인 못 한 것: EPS 를 실제 일러스트레이터에서 열어 보기(구조만 확인), 실사용 로고 다수로 품질 비교.

## 3. 파일 지도

| 파일 | 역할 |
|---|---|
| `src/tools/vector/trace.ts` | 변환 엔진(순수 함수, 브라우저·워커·테스트 공용) |
| `src/tools/vector/output.ts` | 결과 → SVG·EPS 글자, 색 바꾸기/빼기(Look), 배경색 판단, 파일 이름, 작업 크기 |
| `src/tools/vector/export.ts` | 브라우저 전용: 작업 이미지 만들기(`prepareRaster`), PDF(pdf-lib)·PNG 저장 |
| `src/tools/vector/vector.worker.ts` | Web Worker. `traceImage` 실행, 진행률 전송. 취소 = 워커 종료 |
| `src/tools/vector/index.tsx` | 화면(ToolLayout + 설정 패널) |
| `src/tools/vector/trace.test.ts` | vitest 15개 |
| `src/app/registry.ts` | 도구 등록 (`id: 'vector'`, group `image`, 아이콘 `PenTool`, `accepts: ['image']`) — 공용 파일 수정 |
| `src/app/newApps.test.ts` | 새 앱이 신상앱에 자동 등록되므로 기대 목록에 `'vector'` 추가 — 공용 파일 수정 |
| `public/art/vector.webp` | 도구 그림. **임시로 Python 으로 직접 그린 것**(Higgsfield 업로드가 작업 환경에서 막혀서). 다른 art 와 결이 다르니 교체 후보 |

## 4. 엔진 동작 (`trace.ts` → `traceImage`)

1. **팔레트(`choosePalette`)**: `flatMask` 로 상하좌우 이웃과 색 차이가 작은 "평평한" 픽셀만 모아 4비트 색 통 히스토그램 → 많이 쓰인 순으로 Lab ΔE 12 이상 떨어진 색만 채택(자동) → k-평균 6회 → 자동 모드는 ΔE 13 미만 중심을 합침. 경계 중간색(안티에일리어싱·흐림·JPEG 번짐)이 팔레트에 안 들어가는 핵심 장치. 평평한 픽셀이 5% 미만이면 전체 픽셀 사용. 개수 지정 모드는 거리 기준을 22→0.5 로 낮춰 가며 개수를 채움. 최대 24색(화면은 2–16).
2. **색 배정(`assignColors`)**: 픽셀마다 Lab 최근접. 알파 < 128 은 투명(-1).
3. **정리**: `majorityFilter`(3×3 외톨이 픽셀) → `mergeSmallRegions`(넓이 `minArea` 미만 덩어리를 가장 길게 맞닿은 색으로, 최대 6회). 투명은 다른 색이 되지 않지만 투명에 둘러싸인 점은 투명이 됨.
4. **경계 추적(`traceBoundaries`)**: 픽셀 격자선을 따라, 진행 방향 왼쪽이 그 영역이 되게 돈다(왼쪽→직진→오른쪽 우선 = 4연결). 꼭짓점에서 3개 이상 영역이 만나거나 대각 안장점이면 **분기점**. 외곽선을 분기점에서 잘라 **체인**으로 만들고, 이웃 영역이 같은 체인을 반대 방향으로 쓰면 `byLastEdge` 맵으로 찾아 **재사용**. → 맞닿은 두 도형이 같은 곡선을 공유해 틈·겹침이 없다. 분기점 없는 고리는 가장 작은 꼭짓점에서 시작(양쪽이 같은 시작점).
5. **곡선 맞춤(`fitChain`)**:
   - `findCorners`: 앞뒤 k(2–4)칸 방향이 기준각 이상 꺾인 곳 + 비최대 억제. 작은 고리는 기준각을 높임(`+ (4-k)*14`).
   - `cornerBreaks`: 3칸 이내 모서리를 묶고, 들어오는/나가는 변을 늘인 **교점**을 모서리 점으로(3px 이내일 때). 안티에일리어싱으로 깎인 모서리를 날카롭게 되살림.
   - `buildRun`: 모서리 사이는 변의 가운데 점 + 3회 다듬기(양 끝 고정).
   - `fitCubic`: Schneider 방식 3차 베지어(최소제곱 + 뉴턴 재매개변수화 + 최대 오차 지점에서 분할). 오차 `tolerance` 의 0.9배 안이면 선분 하나.
   - 열린 체인 양 끝(분기점)은 이웃과 공유하므로 절대 움직이지 않는다.
6. **결과**: 색마다 `ColorShape { color, contours[], regions }`, 넓은 색부터. 외곽과 구멍은 회전 방향이 반대라 **nonzero 채우기**로 구멍이 뚫림(그래서 PDF·EPS 에서도 그대로 동작).

좌표는 작업 이미지 기준. 출력 때 `OutSize.scale` 을 곱해 원본 크기로. 작업 크기(`workingSize`): 긴 변을 디테일 값(1000/1600/2400) 이하로 줄이고, 600px 미만 작은 그림은 최대 4배 키움.

## 5. 화면 설정 → 엔진 값 (`index.tsx` 위쪽 상수)

| 화면 | 엔진 | 값 |
|---|---|---|
| 색: 자동/개수 정하기 | `colors` | 0 = 자동, 2–16 |
| 자잘한 점 지우기 (0–5) | `minArea` | `[1, 4, 12, 30, 80, 200]`, 기본 2(=12) |
| 곡선 (0–4) | `tolerance` | `[0.4, 0.7, 1, 1.6, 2.5]`, 기본 2(=1) |
| 모서리 | `cornerAngle` | 둥글게 70 · 보통 50 · 날카롭게 35 |
| 디테일 | 작업 긴 변 | 빠르게 1000 · 보통 1600 · 정밀 2400 |
| 도형 사이 틈 메우기 | `Look.gapFill` | 같은 색 선(작업 px 0.6배)을 둘러 렌더러 이음새를 가림 |
| 배경색 빼기 | `backgroundIndex` | 테두리 픽셀의 50% 이상인 색을 숨김 |

설정은 `usePersistentState('onbijjang:vector:settings', …)` 에 저장. 색 바꾸기·빼기는 재변환 없이 `buildSvg` 만 다시 함. 변환은 설정 변경 후 350ms 디바운스 → 워커 새로 띄움(이전 워커 종료).

## 6. 개발 환경 메모

- 테스트: `npx vitest run src/tools/vector`, 타입: `npx tsc --noEmit`.
- 엔진만 빠르게 시험할 때: `.rgba` 원시 파일을 만들어 `npx vite-node` 로 `traceImage` + `buildSvg` 를 돌리고 `rsvg-convert` 로 PNG 를 만들어 눈으로 비교했다(스크립트는 커밋하지 않음).
- 클라우드 작업 환경에서는 `npm ci` 가 `cdn.sheetjs.com`(xlsx)·`api.nuget.org`(onnxruntime-node) 차단으로 실패했다. 그때만 package.json 의 xlsx 를 npm 판으로 잠시 바꾸고 `--ignore-scripts` 로 설치한 뒤 되돌렸다. **PC 의 Claude Code 에서는 평소처럼 `npm install` 하면 된다.** package.json·package-lock.json 은 바꾸지 않았다.

## 7. 알려진 한계와 다음 할 일 후보

- 1px 가는 선은 사라질 수 있음(점 지우기 '끔' + 디테일 '정밀'로 완화). 개선안: 가는 선 전용 처리(골격선 → 선 경로).
- 아주 작은 글자의 안쪽 구멍(O, B)이 각지게 나올 수 있음.
- 사진은 포스터처럼 단순해짐(의도된 범위 밖).
- AI·DXF·EMF 형식 없음. AI 는 PDF 를 `.ai` 로 저장하는 방식으로 쉽게 추가 가능, DXF 는 베지어 → 폴리라인 근사 필요.
- 도구 그림(`public/art/vector.webp`) 교체.
- 대용량(정밀 2400px + 색 16)에서 브라우저 실측 속도 확인. Node 기준 1600×1600 약 1초.
- openvector 에 있는 "영역 직접 고치기(세그멘테이션 편집)"는 아직 없음.
