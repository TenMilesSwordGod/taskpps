# AGENTS.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" �� "Write tests for invalid inputs, then make them pass"
- "Fix the bug" �� "Write a test that reproduces it, then make it pass"
- "Refactor X" �� "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] �� verify: [check]
2. [Step] �� verify: [check]
3. [Step] �� verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

Rules:
    - reply / comment/ commit in Chinese
    - never use hardcoding/simulate data/not sure fallback
    - reduce code duplication, use abstractions where possible
    - use linting tools to check code quality after each change step
    - write tests for new features or changes, and ensure they pass(just run influence domain, run full tests will cost so much time)
    - before start should use find skills to check all skills description for any situatuion    
    - use TDD to write code, ensure each change pass the test
    - python should use uv to manage dependencies, if do not want use uv, can use local: .venv
    - **当原定方案无法完成用户任务时，必须先与用户确认替代方案，禁止擅自切换方案或执行不可逆操作（如 commit/push/创建 PR）**
    - all debug tmp files should store in current folder .debug folder.
    - **所有新增/修改的函数和设计必须有中文注释**：注释解释"为什么这么写"而非"做了什么"（如设计决策、边界条件、兼容考虑）
    - **多次改动叠加注释，不删旧说明**：同一段代码经历多次修改时，在原有注释下方追加新注释，格式 `# v2 (2026-07): 说明` / `# 注意(2026-07): 说明`，保留完整的演进上下文

## 强制 Skill 与上下文规则（2026-12，用户明确要求，高于上述普通规则）

1. **先加载、读原文，不得只看摘要/凭记忆**：任务命中任何 skill（例如 UI/UX 设计、界面评审、React 最佳实践、shadcn 组件、产品文档、文档处理等）时，执行者在改任何代码/文件之前必须调用 `skill` 工具加载对应 skill，并完整读取 SKILL.md 及其与本任务相关的 reference/rules 原文文件。最终回报必须列出：调用的 skill 名、**实际读过的每个文件路径**、执行的 CLI/搜索命令与关键结论，以及如何落地。仅写“已加载 skill”或只给摘要不算完成。
2. **设计任务强制流程**：UI/视觉任务必须先完成（a）完整读对应 skill 的原文参考与真实参考产品截图/官方 blocks，（b）对当前实现真实截图写逐页 audit/缺陷清单与验收标准，再实现；（c）按真实渲染截图自检并迭代。禁止未读原文就自创风格或直接套默认样式。
3. **子代理必须带 skill 与上下文**：
   - 默认用 `subagent_fork` 让子代理继承完整对话上下文（含用户反馈、参考结论、文件状态）；当确实需要空白上下文时，prompt 必须完整包含背景、用户约束、已确认方向、必读文件路径与 skill 名称。
   - 每个子代理 prompt 必须明确要求：开工前调用 `skill` 加载对应 skill、完整读取指定 reference/rules 文件、回报“Skill 证据”。**Lead 必须核验其回报中的证据/文件/命令后才能验收**；没有证据视为未完成，退回补做，不得把“prompt 里要求过 skill”当作已经执行。
   - 并行改同一目录/文件前必须划分互不重叠 scope，并由 lead 合并、跑测试和截图复核。
4. **用户反馈优先级**：用户指出的“丑/不好看/不像参考/图标丑/风格不对”等反馈属于最高优先级；禁止用自创概念、局部换色/换字体包装成“按参考重构”交付。没有真实对照参考与逐页验证不得宣称已完成。
5. 以上规则同样适用于 lead、所有主/子代理；与本文件旧条款冲突处以本节为准。
---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.
