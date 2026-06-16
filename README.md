# yts-claude-code

Claude Code 관련 유틸리티 모음 (v1.0.1).

## 구성

| 디렉터리 | 설명 |
| --- | --- |
| [`yts-claude-statusline/`](yts-claude-statusline/) | Claude Code 상태줄(statusline) 스크립트. |
| [`yts-claude-call-subagent/`](yts-claude-call-subagent/) | 긴 세션에서 컨텍스트 오염을 방지하기 위해 독립된 서브에이전트에 작업을 위임하는 `/call-subagent` 스킬. |

각 하위 프로젝트의 자세한 사용법은 해당 폴더의 문서를 참고하세요.

## 변경 이력

### v1.0.1

- `yts-claude-call-subagent` 추가: 서브에이전트 위임 스킬 (`/call-subagent`)
  - `skills/call-subagent/SKILL.md` — 스킬 본문
  - `.claude/settings.json` — 스킬 등록
  - `docs/superpowers/` — 설계 스펙 및 구현 계획

### v1.0.0

- `yts-claude-statusline` 추가: Claude Code 상태줄 스크립트
