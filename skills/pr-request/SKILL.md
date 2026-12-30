---
name: pr-request
description: “PR을 만들어줘”, “PR 본문을 작성해줘”처럼 구현한 변경의 PR 생성·본문·리뷰 인계를 요청할 때 사용한다.
---

# PR 작성

[공통 실행 경계](../git-workflow/references/execution-boundaries.md), [표기](../git-workflow/references/change-conventions.md), [문체](../git-workflow/references/writing-conventions.md), [라벨](../git-workflow/references/labels.md), [기록 위치](../git-workflow/references/document-links.md)를 따른다.

PR base/head 결정 전에 [프로젝트 전략 정본](../git-workflow/references/project-branch-policy.md)을 읽고 요청과 대조한다. 정책의 PR 대상과 요청이 충돌하거나 필요한 대상이 미정이면 해당 결정·생성을 보류하고 사용자에게 확인한다.

1. 실제 담당 Issue·부모 Issue·현재 계획·부모 AC 대응·diff/commit·검증 결과를 확인한다. 별도 plan/task/handoff가 없다는 이유로 거절하지 않는다. 기존 연결 문서는 읽되 실제 결과와 대조한다. [Issue 연결 검사](../git-workflow/references/issue-link.md)를 적용한다. Issue 없는 PR 예외(경미한 정합성 보완·순수 릴리즈 준비)도 같은 문서의 조건으로 대조하고, 일반 연결 또는 예외 근거가 부족하면 local-pr-draft를 반환한다.
2. AC별 실제 구현·검증·미실행과 중요한 결정·차이·위험·배포/롤백을 [본문과 필수 리뷰 인계](references/pr.md#본문과-필수-리뷰-인계)와 대조한다. 결과가 부족하면 [git-workflow의 공통 구현 절차](../git-workflow/references/implementation.md)로 증거 보완을 인계한다. 테스트 부족은 review-pending이며 ready로 만들지 않는다.
3. [본문 규칙](references/pr.md#본문-작성편집-순서)과 대상 저장소 템플릿의 같은 뜻 절을 따른다. Issue 기준은 복사하지 않고 링크하고 실제 결과만 기록한다.
4. PR에는 마일스톤을 지정하지 않는다. 저장소 기준이 PR 의 마일스톤 지정을 명시한 경우만 그 기준을 따른다. 연결 Issue의 마일스톤 이름 또는 「없음」을 보고(아래 「출력」)에 항상 쓴다. PR 본문에도 쓸 때는 한 줄로 쓴다. [단계별 확인](../git-workflow/references/milestones.md#단계별-확인)을 따른다.
5. 기존 동일 PR·base/head·라벨·승인 범위를 확인하고 승인된 push/PR 생성만 실행한다. 본문 파일(`--body-file`)을 사용한다. assignee 는 실행 계정(`--assignee @me`)으로 지정한다. 실제 URL·headRefOid·본문·Issue 참조·라벨·assignee login을 재확인한다. assignee 지정이 실패하면 PR을 지우거나 다시 만들지 않고 승인 범위에서 assignee 추가만 재시도한다. 접근 불가이면 local-pr-draft다.
6. 관련 Issue가 PR base 저장소와 다른 저장소에 있으면 [다른 저장소의 Issue를 참조하는 PR](../git-workflow/references/issue-link.md#다른-저장소의-issue를-참조하는-pr)을 적용한다. 그 Issue의 「계획」에 적을 단계 한 줄과 PR 링크를 보고하고 승인 뒤 그 Issue 에 저장한다.
7. pr-review에 실제 담당 Issue·부모 Issue·공개 계획·base/HEAD·diff·AC 결과·근거와 독립 기준의 보관 위치를 인계한다. PR 본문이 기본 인계이며 별도 파일/댓글을 자동 생성하지 않는다. GitHub reviewer 지정·댓글 신규 게시/수정은 그 행동이 요청된 경우만 실행한다. PR 생성 승인은 댓글이나 머지 승인이 아니다.

## 출력

PR URL·실제 headRefOid·라벨·assignee login·연결 Issue의 마일스톤·검증 상태·남은 검토·미적용 사유를 반환한다.

AI가 GitHub 에 작성하는 댓글에는 [AI 작성 표기](../git-workflow/references/document-links.md#ai-작성-표기)를 적용한다.
