---
name: git-workflow
description: '“Issue #12 작업을 이어서 진행해줘”, “Issue #12의 계획을 구현하고 검증해줘”, “git workflow로 진행해줘”처럼 Issue 기반 변경의 시작·재개와 다음 단계 선택을 요청할 때 사용한다. 준비된 Issue 계획의 구현·검증과 결과 인계 요청에도 사용한다.'
---

# Git 워크플로우

Issue의 요청·기준·계획 → 구현·테스트·커밋 → PR → 검토 → 사용자 승인 → 머지 확인 → 원격 브랜치·worktree 안전 삭제 → Issue 종료·결과 기록으로 연결한다.
역할은 현재 대화 세션에서도 실행할 수 있다.
단, 그 Issue의 숨긴 검증 기준·입력(구현 세션에 보여 주지 않는 기준)을 작성하거나 읽은 세션은 그 Issue를 구현하지 않는다 ([보관 위치](references/review-criteria.md#보관-위치)).
스킬은 실행 지침이며 scheduler/정책 validator가 아니다.

## 단계 선택

| 요청/상태 | 적용 스킬 | 다음 입력 |
| --- | --- | --- |
| git-workflow 설치·초기화 또는 선택 항목 설치 | [workflow-init](../workflow-init/SKILL.md) | 항목 선택, 선택한 범위만 적용 |
| 대상 프로젝트 AGENTS.md의 워크플로우 선언 초기화·추가 요청 | [workflow-init](../workflow-init/SKILL.md) | 대상 경로·추가 전문·위치 제안, 명시적 승인 후 추가 |
| 코드의 의도·맥락·변경 이유 또는 제안된 변경 영향의 명시 조사 요청 | [git-history](../git-history/SKILL.md) | 읽기 전용 설명; 영향 요청이면 현재 호출·설정·테스트와 유지 조건·검증안 |
| 관리 세션의 하위 세션 보고 재검토, 목표 달성 판정과 진행 순서도 요청 | [goal-flowchart](../goal-flowchart/SKILL.md) | 저장소를 바꾸지 않는 보고; 판정·순서도·차단 요인·권장 순서. Issue 없는 작업 포함. 같은 세션의 이전 순서도는 세션 임시 기록으로 이어 그림 |
| 한 Issue 와 이 세션의 지금 상태(하려던 것·끝난 것·남은 것, 결정하고 바꾼 것, 답을 기다리는 제안) 요청 | [issue-status](../issue-status/SKILL.md) | 저장소를 바꾸지 않는 한 화면 보고. GitHub 실제 상태와 세션 기록으로 작성. Issue 없는 세션 포함 |
| Issue 없음/부족 (경미한 예외는 [공통 기준](references/outcome-scope.md) 먼저 확인) | [issue-create](../issue-create/SKILL.md) | Issue, 의도·영향·달성 조건 |
| Issue의 계획·작업 분해 | [issue-create](../issue-create/SKILL.md) | 담당·부모 Issue 본문 계획·필요한 sub-issue와 관계, 검증·배포 계획, 결정·승인 범위 |
| 준비된 Issue 계획 또는 기존 plan·todo 구현 | [공통 구현 절차](references/implementation.md) | 코드·테스트·실제 결과·commit·PR 인계 |
| 구현 후 PR 준비 | [pr-request](../pr-request/SKILL.md) | PR, AC 결과·검증 근거, HEAD |
| PR·의도·정책·테스트 검증 | [pr-review](../pr-review/SKILL.md) | review, 검토 HEAD, 증거·판단 |
| PR·연결 Issue의 코멘트 확인·처리·회신 | [pr-comment-check](../pr-comment-check/SKILL.md) | 요청별 판단·반영·회신 결과, 조회 완전성·HEAD·남은 행동 |
| 승인·머지·원격 브랜치·worktree 삭제 | [pr-merge](../pr-merge/SKILL.md) | 실제 머지 상태·merge commit과 local/worktree별 삭제 여부 |
| 머지 후 Issue 종료·결과 기록, 진행 안 함·중복 종료 | [issue-close](../issue-close/SKILL.md); 미설치면 대화/임시 인계 | 머지·정리 근거와 게시 권한, 본문 최종 갱신·조회와 결과 댓글 확인 후 승인된 종료, 실제 state·stateReason·본문·댓글 재확인과 원격 head 잔여 보고; 자동 CLOSED Issue도 본문·결과 보완 인계 |
| 커밋 실행·메시지·범위 검토 요청 | [commit-rule](../commit-rule/SKILL.md) | 승인된 범위의 commit |
| 프로젝트 브랜치 전략 초기화·기록 요청 | [workflow-init](../workflow-init/SKILL.md) | 기존 관행 요약·전략안·정본 위치와 최소 읽기 연결의 명시적 승인 |
| 브랜치 전략 검토·분기·hotfix 요청 | [공통 브랜치 정책](references/project-branch-policy.md) | 프로젝트 정본 읽기·확정 규칙·분기 결과·미정 항목 |
| 마일스톤 운영 설정·초기 생성 요청 | [workflow-init](../workflow-init/SKILL.md) | 저장소 기준·초기 대상·승인된 설정 |
| 릴리즈 요청 | [git-release](../git-release/SKILL.md) | 고정 범위의 노트·발행 상태 |
| 대상 저장소의 Issue·PR 템플릿 설치 요청 | [workflow-init](../workflow-init/SKILL.md) | 복사한 파일·기존 파일 차이·라벨 상태 |

“커밋 검토”는 메시지·범위·분리라면 commit-rule, 코드 동작·의도·정책·테스트라면 pr-review로 선택한다.
두 종류를 모두 요청하면 각 범위를 적용한다.

개념·상태·이력·변경 영향 질문은 읽기 전용이다. “왜 이렇게 구현했는지 알려줘”처럼 조사 의미가 명시된 요청을 git-history로 연결하며, 일반 수정·승인된 Issue 구현 전체에 필수 조사나 반복 승인을 추가하지 않는다.
기존 작업의 late-entry는 현재 상태부터 Issue·plan·증거를 연결한다.
후속 변경은 [작업 단위·Issue 예외·완료 보고](references/outcome-scope.md)를 먼저 적용한다. 열린 관련 Issue의 의도·범위·AC를 대조해 재사용하고 독립 추적이 필요한 새 결과만 분리를 제안한다.
종료 코멘트의 양식·게시 검증은 issue-close가 담당하며 이 워크플로우에서 중복 구현하지 않는다.
모든 파일을 한 번에 읽지 않고 현재 단계와 관련 기준만 읽는다.

## 구현 진행

구현 요청은 [공통 구현 절차](references/implementation.md)의 준비 확인·구현·검증·결과 인계를 실행한다. 역할 분리는 대상 AGENTS.md를 따른다. 메인과 구현자가 분리되면 담당·부모 Issue, 공개 계획·선행 조건, 범위·작업 위치·base/HEAD, [검증 준비 상태](references/execution-boundaries.md#검증-준비)와 승인 범위를 연결해 인계하고 메인은 결과를 독립 확인한다. 부족한 결과는 같은 공개 근거와 실패 지적으로 수정을 인계한다.

Issue 작성만 또는 계획만 요청되면 구현으로 확대하지 않는다.

## 실행 기준

[공통 실행 경계](references/execution-boundaries.md)를 적용한다.
제목은 [변경 표기](references/change-conventions.md), 기록은 [문체](references/writing-conventions.md)를 따른다.
Issue/PR 분류와 진행 기록에는 [라벨](references/labels.md)과 [문서 링크](references/document-links.md)를 읽는다.
사용자에게 결정을 물을 때는 [제안 형식](references/proposal-format.md)을 따른다. `**제안:**` 한 줄 아래에 「검토한 것」「판단」「선택하지 않으면」「다른 의견을 내면」 네 줄을 추가한다.

[전체 흐름](../../README.ko.md#작동-방식), [로컬 파일럿](../../docs/examples/python-version-upgrade/local-pilot.md)을 참고한다.
