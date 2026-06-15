# yts-claude-model-proxy — 설계 문서

- **작성일**: 2026-06-15
- **상태**: 설계 확정 (구현 전)
- **산출물 파일명**: `yts-claude-proxy.mjs`
- **대상 런타임**: Node.js 18+ (내장 `http` + 전역 `fetch`, 무의존성)

---

## 1. 개요 / 목적

사내망에서 서로 다른 base URL을 가진 **Anthropic API 호환 로컬 모델**들을, 하나의 Claude Code
세션에서 `/model` 명령어로 전환하며 사용할 수 있게 해주는 경량 라우팅 프록시.

Claude Code는 `ANTHROPIC_BASE_URL`로 지정된 단일 엔드포인트에만 요청을 보내며, 요청 바디의
`model` 필드에는 사용자가 `/model`로 선택한 문자열이 그대로 실린다. 본 프록시는 그 `model` 값을
설정 파일의 **alias 키**와 매칭하여, 적절한 로컬 모델 서버(base_url + api_key + 실제 model_name)로
요청을 다시 보내고 응답(스트리밍 포함)을 그대로 되돌려준다.

### 동작 한 줄 요약

```
Claude Code ──(model: "QWEN-3.6-35B")──▶ 프록시(localhost:6522)
                                            │  alias 매칭 → model_name 치환
                                            │  x-api-key 주입, base_url로 포워드
                                            ▼
                                     로컬 모델 서버(http://common.aaa.com)
```

---

## 2. 범위

### In scope
- 단일 `.mjs` 파일, 무의존성 프록시 서버.
- `~/.claude/claude-model-proxy-config.json` 로드 및 요청마다 자동 리로드(변경 감지).
- 요청 바디 `model` 필드 → alias 매칭 → 실제 `model_name` 치환.
- 대상 `base_url` + `api_key`로 요청 포워딩, 응답 스트리밍 패스스루.
- 미등록 모델 요청 거부(HTTP 400, 사용 가능 alias 목록 안내).
- 시작 배너 / 요청당 1줄 로그 / 명확한 에러 응답.

### Out of scope (YAGNI)
- **요청/응답 포맷 변환 없음.** 대상 서버가 Anthropic Messages API 스키마를 그대로 말한다고 가정.
  OpenAI 형식 등으로의 변환은 구현하지 않는다.
- TLS/인증서 처리 — 대상이 전부 `http://`이므로 고려하지 않는다.
- 다중 사용자 공유 인스턴스 — 각 사용자가 자신의 프록시를 자신의 호스트에서 실행한다(127.0.0.1).
- 인증/권한 게이트, 사용량 측정, rate limit, 로드밸런싱.
- 웹 UI / 관리 콘솔.

---

## 3. 용어

| 용어 | 의미 |
|------|------|
| **alias** | config `models`의 키. 사용자가 `/model`에 입력하는 문자열이자, 요청 바디 `model`로 들어오는 값. |
| **target** | alias가 가리키는 라우팅 대상 = `{ base_url, api_key, model_name }`. |

---

## 4. 설정 파일 스펙

### 4.1 경로
`~/.claude/claude-model-proxy-config.json`
(Windows에서는 `%USERPROFILE%\.claude\claude-model-proxy-config.json` — `os.homedir()` 사용.)

### 4.2 스키마

```jsonc
{
  "port": 6522,                 // 선택. 프록시 바인딩 포트. 누락 시 6522.
  "models": {                   // 필수. 최소 1개.
    "<alias>": {
      "base_url": "http://...", // 필수. 대상 서버 (스킴 포함, 경로 prefix 허용).
      "api_key":  "sk-...",     // 필수. 대상으로 보낼 x-api-key 값.
      "model_name": "..."       // 필수. 대상에 실제로 전달할 모델 이름.
    }
  }
}
```

### 4.3 규칙
- `port`: 누락 시 기본값 `6522`. 바인딩은 항상 `127.0.0.1`(고정, config로 변경 불가).
- `models`: 키 = alias, 값 = target. 개수 제한 없음.
- 같은 `base_url` + `api_key` 조합에 여러 alias 등록 가능. `model_name`은 alias마다 다를 수도, 같을 수도 있음.
- alias 키에는 괄호 등 특수문자 허용 (예: `QWEN-3.6-35B(Design)`).

### 4.4 예시 (요청 원본 그대로)

```json
{
  "port": 6522,
  "models": {
    "QWEN-3.6-35B":         { "base_url": "http://common.aaa.com", "api_key": "sk-corp-key-001", "model_name": "qwen-3.6-35b" },
    "GLM-5.1":              { "base_url": "http://common.aaa.com", "api_key": "sk-corp-key-001", "model_name": "glm-5.1" },
    "KIMI-2.6":             { "base_url": "http://common.aaa.com", "api_key": "sk-corp-key-001", "model_name": "kimi-k2.6" },
    "QWEN-3.6-35B(Design)": { "base_url": "http://10.1.2.3:8080",  "api_key": "sk-corp-key-002", "model_name": "qwen-3.6-35b" }
  }
}
```

---

## 5. 아키텍처 / 동작 흐름

단일 프로세스, 단일 파일. 구성 요소(논리적 단위):

1. **Config 로더** — config 파일을 읽고 검증하고 정규화. mtime 기반 캐시.
2. **Router** — 요청 바디의 `model`을 alias와 매칭하여 target 결정(미매칭 → 400 거부).
3. **Forwarder** — target으로 fetch 요청 구성(헤더/인증/바디 치환), 응답 스트림 패스스루.
4. **Logger** — 시작 배너 + 요청당 1줄 로그 + 에러 로그.

### 요청 처리 흐름

```
HTTP 요청 수신 (127.0.0.1:port)
  └─ Config 로더: mtime 변경 시 리로드 (실패 시 마지막 정상 config 유지)
  └─ 바디 전체 버퍼링
  └─ JSON 파싱 시도
       ├─ 성공 & model 존재 → Router로 alias 매칭
       │     ├─ 매칭 → target.model_name으로 치환 후 포워드
       │     └─ 미매칭 → HTTP 400 (Unknown model) 반환, 포워드하지 않음
       └─ model 없음/파싱 불가 → HTTP 400 (Bad Request) 반환
  └─ Forwarder: target.base_url + 원본 path/query 로 fetch
       (헤더 재구성, x-api-key 주입, 치환된 바디 전송)
  └─ 업스트림 응답 status/headers 복사, 바디 스트림 패스스루 (SSE 포함)
  └─ 요청 1줄 로그 기록
```

---

## 6. 라우팅 규칙 상세

- 매칭은 **정확 일치(대소문자 구분)**. `model` 값이 alias 키와 정확히 같아야 매칭.
- 매칭 성공: 바디 `model`을 `target.model_name`으로 치환 후 포워드.
- **매칭 실패(미등록 모델): HTTP 400 반환, 포워드하지 않음.** 응답 본문에 사용 가능한 alias 목록을 포함.
  `model` 필드가 없거나 바디 파싱이 불가한 경우도 동일하게 400으로 거부한다(폴백 없음).
  - **백그라운드 모델 주의**: Claude Code는 메인 모델 외에 백그라운드용 small/fast 모델로도
    요청을 보낸다(제목 생성·요약 등). 폴백이 없으므로, 그 모델 이름이 config의 alias로 등록되어
    있지 않으면 백그라운드 요청은 400으로 실패한다. 이를 피하려면 해당 모델 이름을 alias로
    등록하거나, `ANTHROPIC_SMALL_FAST_MODEL`을 등록된 alias로 지정해야 한다(§11 참고).
- 대상 URL 구성: `base_url`의 끝 슬래시를 제거한 뒤 들어온 요청의 `path + query`를 그대로 이어붙임.
  - 예: `base_url=http://common.aaa.com`, 요청 `/v1/messages?beta=true`
    → `http://common.aaa.com/v1/messages?beta=true`

---

## 7. 요청/응답 처리

### 7.1 엔드포인트
- `/v1/messages` — 주 추론 요청 (스트리밍/비스트리밍).
- `/v1/messages/count_tokens` — 토큰 카운트(바디에 `model` 포함, 동일 치환 로직).
- 기타 `/v1/*` — 동일 포워딩 로직 적용(바디의 `model`을 alias로 매칭, 미등록 시 400).
- `GET /` — 프록시 자체 응답(대상으로 포워드하지 않음): 상태 OK + 현재 로드된 alias 목록(키만, api_key 비노출). 디버깅/헬스체크용. 그 외 비-`/v1` 경로도 동일하게 프록시 자체에서 처리(404 또는 정보 응답).

### 7.2 요청 헤더 (프록시 → 대상)
- 들어온 헤더를 복사하되 다음을 처리:
  - `host` 제거(대상 호스트로 자동 설정).
  - `content-length` 제거(치환 후 재계산).
  - `authorization` 제거.
  - **`x-api-key`를 `target.api_key`로 설정**(Anthropic 표준 인증).
  - `anthropic-version`은 들어온 값 유지, 없으면 `2023-06-01` 기본 설정.
  - `accept`, `content-type` 등 나머지는 그대로 전달.

### 7.3 응답 처리 (대상 → Claude Code)
- 업스트림 **status code 그대로** 반영.
- 업스트림 응답 헤더를 복사하되 `content-encoding`과 `content-length`는 제거
  (undici가 본문을 이미 디코딩하므로 헤더를 남기면 클라이언트에서 이중 디코딩/길이 불일치 오류 발생).
- 본문은 스트림으로 패스스루: `Readable.fromWeb(response.body).pipe(res)`.
  - 스트리밍 응답(`text/event-stream`)도 동일 경로로 그대로 전달됨.
- 업스트림 요청에 **타임아웃을 설정하지 않음**(장시간 생성/긴 에이전트 호출 보호).

---

## 8. Config 자동 리로드 / 견고성

- 매 요청 시작 시 config 파일의 `mtime`을 확인.
  - 변경됨 → 다시 읽고 검증 후 캐시 교체.
  - 변경 없음 → 캐시 사용(파일 I/O 생략).
- 리로드 중 파일 읽기/JSON 파싱/검증 실패 시:
  - **마지막 정상 config를 그대로 유지**하고 경고 로그 1줄 출력
    (사용자가 편집 중 일시적으로 깨진 JSON을 저장해도 실행 중 세션이 죽지 않게).

---

## 9. 에러 처리

| 상황 | 처리 |
|------|------|
| 시작 시 config 파일 없음 | 경로와 예시를 포함한 안내 메시지 출력 후 `exit(1)`. |
| 시작 시 config JSON 손상/`models` 비어있음 | 구체적 원인 출력 후 `exit(1)`. |
| 포트 이미 사용 중(EADDRINUSE) | "포트 N 사용 중 — config의 port를 변경하세요" 안내 후 `exit(1)`. |
| 요청 시 리로드 실패 | 마지막 정상 config 유지 + 경고 로그(요청은 정상 처리). |
| **등록되지 않은 모델 요청** | **`400`, 사용 가능 alias 목록을 포함한 에러 JSON 반환** + 로그. 포워드 안 함. |
| 요청 바디에 `model` 없음 / JSON 파싱 실패 | `400` Bad Request 반환(폴백 없음). |
| 대상 서버 연결 실패/타임아웃(fetch throw) | `502`, Anthropic 에러 JSON 형식 본문 반환 + 에러 로그. |

Anthropic 에러 JSON 형식 예:
```json
// 미등록 모델 (400)
{ "type": "error", "error": { "type": "invalid_request_error", "message": "Unknown model 'gpt-4'. Available: QWEN-3.6-35B, GLM-5.1, KIMI-2.6" } }
// 업스트림 연결 실패 (502)
{ "type": "error", "error": { "type": "api_error", "message": "upstream connect failed: ..." } }
```

---

## 10. 로깅 / 시작 배너

### 시작 배너 (stdout)
- 바인딩 주소/포트, config 경로.
- 로드된 alias 목록(키만).
- 설정해야 할 환경변수 안내:
  `ANTHROPIC_BASE_URL=http://localhost:<port>`.

### 요청당 1줄 로그
- 형식 예: `2026-06-15T10:22:01Z  QWEN-3.6-35B → qwen-3.6-35b@common.aaa.com  200  1843ms`
- 미등록 모델 요청 시 400과 함께 기록(예: `... gpt-4  400 unknown model`).
- **요청/응답 바디 내용은 로깅하지 않음**(프롬프트/응답에 민감정보 포함 가능).

---

## 11. 사용 방법

1. 프록시 실행:
   ```
   node yts-claude-proxy.mjs
   ```
   (config는 `~/.claude/claude-model-proxy-config.json`에서 자동 로드.)

2. 같은 호스트에서 환경변수 설정 후 Claude Code 실행:
   ```
   set ANTHROPIC_BASE_URL=http://localhost:6522   (Windows cmd)
   $env:ANTHROPIC_BASE_URL="http://localhost:6522" (PowerShell)
   export ANTHROPIC_BASE_URL=http://localhost:6522 (bash)

   set ANTHROPIC_API_KEY=dummy   # 프록시가 실제 키를 주입하므로 더미값이면 됨
   claude
   ```

3. 세션 내에서 `/model <alias>` 로 모델 전환 (예: `/model GLM-5.1`).

> **백그라운드 모델 설정(중요)**: 미등록 모델은 400으로 거부되므로(폴백 없음), Claude Code가
> 백그라운드용으로 쓰는 small/fast 모델 이름도 처리되어야 한다. 다음 중 하나를 권장:
> - 그 모델 이름을 config의 alias로도 등록, 또는
> - `ANTHROPIC_SMALL_FAST_MODEL=<등록된 alias>` 를 함께 설정하여 백그라운드 요청이
>   등록된 모델로 가도록 한다.
> 설정하지 않으면 백그라운드 요청이 400으로 실패하며 일부 기능(제목 생성 등)이 동작하지 않는다.

---

## 12. 보안 고려사항

- `127.0.0.1`에만 바인딩 — 외부 네트워크 노출 없음. api_key가 호스트 밖으로 나가지 않음.
- config에는 사내 api_key가 평문 저장됨 — 파일 권한은 사용자 OS 책임(별도 처리 안 함).
- 로그에 api_key/바디를 남기지 않음.

---

## 13. 기술 제약 / 가정

- **Node 18+** 필요(전역 `fetch`/`Readable.fromWeb`). 외부 npm 의존성 없음.
- 대상 서버가 **Anthropic Messages API 스키마**를 그대로 수용한다고 가정(포맷 변환 없음).
- **가정(구현 후 검증 필요)**: Claude Code가 `/model`에 입력한 alias 문자열(괄호 포함)을
  요청 바디 `model` 필드에 **그대로** 실어 전송한다. 만약 Claude Code가 알 수 없는 모델명을
  거부하거나 변형한다면 별도 대응 필요.

---

## 14. 검증 / 테스트 계획

1. **config 로드**: 정상/누락/손상/빈 models 각 케이스에서 기대 동작(시작 또는 exit) 확인.
2. **라우팅 매칭**: 등록된 alias → 올바른 target/model_name 치환 확인. 미등록 alias → 400 +
   사용 가능 목록 반환 확인. `model` 부재/파싱 불가 → 400 확인.
3. **비스트리밍 요청**: `/v1/messages`(`stream:false`) 정상 응답 패스스루.
4. **스트리밍 요청**: `stream:true` → SSE 청크가 끊김 없이 전달되는지 확인.
5. **count_tokens**: `/v1/messages/count_tokens` 치환·응답 확인.
6. **자동 리로드**: 실행 중 config에 alias 추가 → 재시작 없이 새 alias로 라우팅됨 확인.
   손상 저장 → 마지막 정상 config 유지 확인.
7. **에러 경로**: 미등록 모델 400, 대상 서버 다운 시 502 + 에러 JSON, EADDRINUSE 안내 확인.
8. **End-to-end**: 실제 Claude Code에서 `ANTHROPIC_BASE_URL` 지정 → `/model`로 전환하며
   여러 모델 사용. 백그라운드 small/fast 모델을 alias로 등록(또는 `ANTHROPIC_SMALL_FAST_MODEL`
   지정)하면 정상 동작하고, 미등록 시 400으로 실패하는지 확인.

---

## 15. 비목표 (YAGNI 재확인)

- 포맷 변환, TLS 처리, 다중 사용자 공유, 인증 게이트, rate limit, 로드밸런싱, 웹 UI.

---

## 16. 열린 항목 / 향후

- (검증) Claude Code의 `/model` alias 전달 방식 실측 — §13 가정 항목.
- (선택) 향후 필요 시 `GET /`의 alias 목록을 더 풍부하게(대상 host 등) 확장 가능.
