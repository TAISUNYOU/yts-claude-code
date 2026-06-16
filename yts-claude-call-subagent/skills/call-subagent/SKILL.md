---
name: call-subagent
description: Use when the user types /call-subagent followed by a task description. Delegates work to fresh subagents with isolated context to avoid context pollution in long sessions. The main agent analyzes the task, clarifies any ambiguities with the user, then dispatches one or more subagents sequentially. Use whenever the user wants to run any task via subagents, wants to avoid context pollution, or explicitly uses the /call-subagent command.
---

# Call Subagent

Delegate work to fresh subagents with clean, isolated context — preventing context pollution that accumulates in long sessions.

**Core Principle:** Each subagent receives only the information it needs for its specific task. It must be able to complete the work without knowing the conversation history between main agent and user.

## Trigger

`/call-subagent <task description>`

---

## Phase 1: Analyze the Request

Parse the user's task description and identify:
- The goal
- Target files or code
- Constraints or requirements

**Before dispatching any subagent**, check for ambiguities. Ask the user if any of these are true:
- Target file or scope is unspecified
- The request has two or more plausible interpretations
- Required information is missing (e.g., which approach to use, which branch)

Ask **one question at a time**. Wait for the user's answer before asking the next. Only proceed to Phase 2 once the request is fully clear.

---

## Phase 2: Plan the Tasks

Decide how many subagents are needed — use your judgment, there is no fixed rule.

A good signal for splitting: if the work has clearly distinct steps where one step's output feeds directly into the next, split them into separate tasks. Do not split independent work — run it in a single subagent. Default to a single subagent unless a dependency chain exists.

For each task, define:
- **Goal:** what this task must accomplish
- **Input files/resources:** what the subagent needs to read or access
- **Dependency:** whether it requires the previous task's output
- **Completion criteria:** how to know the task is done

---

## Phase 3: Build Subagent Prompts

For each task, construct a self-contained prompt using this template. Fill in every field explicitly — never leave placeholders.

```
[역할]
당신은 다음 업무를 수행하는 전문 에이전트입니다.

[업무 목표]
<이 task에서 정확히 무엇을 해야 하는지 명시>

[필요 컨텍스트]
- 작업 디렉토리: <절대 경로>
- 관련 파일: <파일 경로 목록>
- 제약 조건: <있는 경우 명시, 없으면 생략>

[이전 단계 결과]
<이전 subagent의 출력 결과 — 첫 번째 task라면 이 섹션 전체 생략>

If the previous output is long, summarize the relevant parts and note that it was truncated.

[완료 기준]
<무엇을 완료했을 때 이 task가 끝났다고 볼 수 있는지>
```

> **Language note:** The section labels above (`[역할]`, `[업무 목표]`, etc.) are examples. Translate them to match the language of the user's request when building the actual prompt.

**Do NOT include in the prompt:**
- The conversation history between main agent and user
- Results from tasks unrelated to this one
- File contents or context unrelated to this task

The test: could the subagent complete this task having never seen the main conversation? If yes, the prompt is complete.

---

## Phase 4: Execute Subagents

### Single task
Dispatch one subagent with its prompt. Wait for the result before proceeding to Phase 5.

### Multiple tasks
Dispatch Task 1. When it completes, include its output in Task 2's prompt under `[이전 단계 결과]`. Continue sequentially until all tasks complete.

**Never dispatch multiple subagents in parallel** — tasks are sequential because each may depend on the previous output.

---

## Phase 5: Review and Report

After all subagents complete:

1. **Review:** Did each task meet its completion criteria? Were there errors or incomplete results?
2. **If a subagent failed or produced incomplete results:** Report the failure to the user and ask whether to retry.
3. **Report to the user** using this format:

Render this report in the language of the user's request.

```
✅ 완료: <업무를 한 줄로 요약>

[수행 내용]
- Task 1: <무엇을 했는지>
- Task 2: <무엇을 했는지>

[결과]
<주요 변경사항 또는 산출물>
```
