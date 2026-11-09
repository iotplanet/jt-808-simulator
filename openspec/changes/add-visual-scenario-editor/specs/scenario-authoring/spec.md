# Spec Delta

## Purpose

让使用者以可视化步骤编排和动态表单创建、修改 JT/T 808 交互场景，并与 JSON 源码编辑互通。两种方式使用同一份可导入、导出的场景文件，在项目和公共场景中保持一致的编辑与校验行为。

## ADDED Requirements

### Requirement: Visual and source modes share the scenario text
The editor SHALL provide visual and JSON modes for project and shared scenarios, using the existing scenario text as their common content. Switching modes MUST NOT rewrite unedited content or discard invalid JSON drafts.

#### Scenario: Edit through both modes
- **WHEN** a user changes a step interval visually and then changes its value in JSON mode
- **THEN** each mode shows the latest value and the existing resource save workflow persists that text

#### Scenario: Create directly in the visual editor
- **WHEN** a user clicks new scenario in a project or shared scenario library
- **THEN** an empty scenario opens directly in visual mode with explicit template and JSON import entries
- **AND** entering a template is optional, returning preserves the previous content, and generating clearly returns to visual authoring

#### Scenario: Incomplete or ambiguous source
- **WHEN** the source has invalid JSON, duplicate object keys, incompatible document structure or unsupported rendering size
- **THEN** the editor preserves it and explains that visual editing requires source corrections without resetting the document

### Requirement: Hierarchical step authoring
The visual editor SHALL support adding, duplicating and deleting all current step types and ordering steps by drag or buttons. It SHALL display loop and periodic children, support moving into and out of these containers, and reject moving a step into its own descendant.

#### Scenario: Reorder and reparent
- **WHEN** a user moves a step to a different sequence
- **THEN** its complete subtree is retained and the destination sequence determines its new execution order

#### Scenario: 从步骤操作栏选择移动目标
- **WHEN** 用户在步骤参数上方打开“移动到…”菜单
- **THEN** 菜单列出主流程末尾及可用循环、周期的子步骤末尾，并显示名称、所属层级与步骤 ID
- **AND** 选择目标直接移动完整子树，可撤销；自身及其后代不作为目标，已经位于目标末尾的选项禁用
- **AND** 参数表单底部不再重复展示目标选择与移动按钮，未完成输入及只读引用沿用原有编辑限制

#### Scenario: Drag with a pointer in Web or Desktop
- **WHEN** a user holds a step handle and moves the pointer beyond the activation threshold
- **THEN** the editor displays a drag preview and highlights the insertion point before or after the hovered row, or inside a destination container
- **AND** releasing over a valid target moves the step, while Escape, pointer cancellation, window blur, outside drops and self-descendant targets leave the source unchanged

#### Scenario: Duplicate a periodic block
- **WHEN** a user duplicates a block containing sends and waits
- **THEN** new step identifiers are globally unique, internal request references target the new sends and external references remain unchanged

### Requirement: Dynamic step and message forms
The editor SHALL present fields appropriate to each step type, including durations, request selection, assertions, variable extraction and bindings, position generation, raw frames and common structured messages. Fields without specialized controls SHALL remain available through generic typed fields or JSON editing.

#### Scenario: Add and configure a send
- **WHEN** a user adds a structured send and selects a common message
- **THEN** its complete message template and editable fields are provided without requiring a handwritten JSON object

### Requirement: Optional display aliases are separate from step identities
Every step type SHALL support an optional string `alias` in both visual and JSON modes. The step list and parameter heading SHALL prefer a nonblank alias and otherwise show the default action title. IDs SHALL remain visible, globally unique and authoritative for execution and request references. Aliases MAY contain Unicode and MAY repeat. Copying, moving, saving and exchanging scenarios SHALL retain aliases, and scenarios without aliases SHALL remain supported by Rust and the workbench.

#### Scenario: Distinguish two delays
- **WHEN** a user names two delay steps using aliases such as registration delay and reporting delay
- **THEN** each list row shows its alias and stable ID, and clearing an alias restores the default delay title without changing its ID or duration

#### Scenario: Copy an aliased step
- **WHEN** a user copies or moves a step or block containing aliases
- **THEN** aliases are preserved while the existing ID and request remapping rules apply, and Rust preflight does not treat repeated aliases as duplicate IDs

### Requirement: Editing preserves untouched values and flags broken references
Visual edits SHALL preserve untouched fields and exact JSON numeric literals. Renaming a unique step SHALL update matching request references. Deleting or moving steps SHALL surface invalid request order or scope through diagnostics rather than silently changing execution rules.

#### Scenario: Precise values survive unrelated edits
- **WHEN** a document includes a 64-bit integer, unusual numeric representation or custom field and the user changes another field or reorders steps
- **THEN** the untouched values and numeric tokens are retained exactly

#### Scenario: Move wait before send
- **WHEN** a wait is moved before the request it references
- **THEN** the editor retains the requested order and reports the invalid reference for correction

### Requirement: Existing resource and execution boundaries
Visual editing SHALL honor read-only project resource bindings and the existing project/shared resource save flows. It MUST NOT initiate simulator execution, alter running snapshots or introduce a separate execution format. Rust preflight remains authoritative.

#### Scenario: Fixed shared scenario in a project
- **WHEN** a project resource is pinned to a shared scene version
- **THEN** the visual editor presents it without mutation controls until the source is detached
