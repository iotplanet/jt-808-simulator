# Spec Delta

## Purpose

为同一账号的多个模拟项目提供可复用的测试服务器与场景资源，并通过固定版本、显式更新和完整项目快照保持长期运行及跨宿主导出的可重复性。

## ADDED Requirements

### Requirement: Account-owned versioned resource library
The system SHALL persist named server presets and scenario resources per account, support bounded listing, creation, immutable revisions, optimistic edits, deletion and project usage queries, and prevent access through another account or a revoked session.

#### Scenario: Resource ownership and revision conflict
- **WHEN** a user edits an old resource revision or accesses another user's resource identifier
- **THEN** the system rejects the stale edit or returns the same not-found result as an absent resource without exposing other users' data

### Requirement: Discoverable shared resource workbench
Web and Desktop SHALL expose the same resource library outside project navigation, with forms for servers, templates and JSON guidance for scenarios, version and usage details, and project resource publication.

#### Scenario: Create reusable resources
- **WHEN** a user creates a named server with TCP and UDP ports or creates a scenario from a template
- **THEN** the resource is selectable by that user's projects without exporting or reimporting JSON

#### Scenario: Compare server configuration without expanding rows
- **WHEN** a user browses saved server resources
- **THEN** each row groups its name and description and shows the saved host, configured TCP/UDP ports, revision and update time without opening the editor
- **AND** transport tags describe configuration rather than connection health, and the total count and pagination remain in the table footer

#### Scenario: Test a draft server endpoint from the execution host
- **WHEN** an authenticated user chooses the test action beside a valid TCP or UDP port in a new or existing server form
- **THEN** the shared Rust host probes the current unsaved endpoint with a three-second total deadline and at most eight concurrent probes, without saving the form or creating a terminal or run
- **AND** TCP success means a connection was established and closed without application data; UDP sends an empty datagram and distinguishes a received response from an unconfirmed send, without declaring a silent port closed
- **AND** the form reports timing, resolution errors, refused connections and timeouts, and discards stale results when the host, port or resource editor changes

#### Scenario: Inspect usage before editing a saved resource
- **WHEN** a user chooses version and project usage from an existing server or scenario editor without modifying or saving the resource
- **THEN** the workbench displays project usage and saved-revision update controls without requiring a source save
- **AND** the saved revision is labeled explicitly and unsaved library edits are excluded from project updates and retained afterwards

### Requirement: Compact server editing and separate saved-version inspection
Web 和 Desktop SHALL 使用紧凑的服务器行内表单，不嵌套折叠区域或重复标题。历史版本与项目引用 SHALL 在独立抽屉中展示，保留精确编辑草稿，并分别保留已读取的版本和尚未提交的版本输入。保存已有服务器 SHALL 更新编辑基线，并保留展开状态、列表顺序和滚动位置，直到用户主动刷新列表。新建服务器保存成功后 SHALL 返回列表，新服务器行默认收起。

#### Scenario: 新建服务器后返回收起的列表
- **WHEN** 用户成功保存一个新的服务器资源
- **THEN** 工作台展示服务器列表，新服务器行处于收起状态
- **AND** 点击该行可展开已保存的配置，以第一个修订作为编辑基线

#### Scenario: Save and continue editing without moving the resource row
- **WHEN** a user saves an existing server resource and edits it again
- **THEN** the same row remains expanded at its prior list position, the next save uses the newly saved revision, and project references remain unchanged
- **AND** explicit list refresh may restore the server's canonical ordering

#### Scenario: Inspect a historical revision without replacing the current draft
- **WHEN** a user edits an endpoint, opens the drawer, reads an older version and inspects or updates project references
- **THEN** the preview and project update use the explicitly loaded saved version, while closing the drawer restores the untouched endpoint draft
- **AND** project usage is loaded on demand in its drawer tab and is not repeated below the inline form or scene editor

### Requirement: Scenario document workspace
Web and Desktop SHALL provide a paged scenario navigator and an independent document editor with separately scrolling steps and parameters. The editor SHALL group metadata and variables in settings, use a compact document toolbar, and expose saved versions and project usage on demand.

#### Scenario: Switch scene documents while editing
- **WHEN** a user edits a shared scenario, switches to another scenario and reopens the first
- **THEN** its resource form, exact source draft, selected step and scrolling context are retained separately from the other document, and the editor is outside a table collection
- **AND** closing tool windows does not remount the document, and switching to JSON displays a source editor that uses available workspace height

#### Scenario: Browse and edit a scene as a document
- **WHEN** a user opens or reselects a shared scenario
- **THEN** it remains open, the navigator and step list can be resized, the navigator can be collapsed, and step summaries explain configured actions without requiring IDs
- **AND** resource metadata and variables share scene settings, existing documents initially select the first step, and new blank documents start in settings
- **AND** the add-step menu identifies whether the new step follows the selection or belongs inside a selected loop or periodic block, while drag targets appear during dragging

#### Scenario: Save only actual changes and retain editing context
- **WHEN** a user changes a shared scenario or restores its exact saved contents
- **THEN** the dirty marker reflects exact name, description and source differences, and saving an unchanged existing document is disabled
- **AND** the save action and document save shortcut create the next immutable revision, leave project references unchanged, and preserve the selected step after saving
- **AND** discarding changes restores only the current document's saved baseline and leaves other document drafts intact

#### Scenario: Inspect basic validation without confusing it with execution
- **WHEN** a user inspects the compact validation status in the scene footer
- **THEN** details show basic format and request-reference issues with source locations, explicitly distinguish project preflight and network execution, and retain access to the authoring guide

#### Scenario: Edit the same scene draft in a full-screen modal
- **WHEN** a user enters full-screen editing from a shared scene document toolbar and returns to the workspace
- **THEN** Web and Desktop use a HeroUI full-screen modal with the same draft, retaining selected steps, unfinished fields, undo and redo history, source mode and scrolling context
- **AND** saving and saved-version inspection remain available inside the modal, a newly created scene stays full-screen after its first save, and save errors are visible within the modal
- **AND** exiting does not save or discard changes, Escape closes the topmost menu or drawer before the editor, and dismissal is disabled while saving or importing
- **AND** document toolbars respect the host's native window-button inset, and the add-step menu uses the same icons and semantic colors as the step list

#### Scenario: Compare message fields and JSON in resizable panes
- **WHEN** a user chooses the side-by-side layout in a send step's message section
- **THEN** Web and Desktop display independently scrolling message-body fields and the complete message JSON with a draggable separator, keyboard width adjustment and a double-click reset
- **AND** the document retains its layout and preferred width across step and full-screen changes, temporarily stacks the panes when space is insufficient, and preserves unapplied JSON while changing layouts
- **AND** only one complete message JSON editor is shown, valid message edits synchronize to the form without a transient disabled or faded state, and field edits preserve untouched exact numbers, unknown data and variable bindings

#### Scenario: Keep incomplete message JSON without overwriting the last valid form
- **WHEN** a user edits the complete message JSON into incomplete syntax, duplicate properties or an invalid message envelope
- **THEN** the editor retains that exact input and the last valid form, explains the problem beside the JSON, and prevents saving or overwriting the pending JSON from the message-body fields or type selector
- **AND** repairing the input automatically resumes synchronization without an apply action, a local reset restores the last synchronized message, and successful synchronization retains the JSON editor's focus and caret without a global pending-input banner
- **AND** local synchronization status reserves stable height and reset space, and message inputs and selectors use the default HeroUI field appearance with aligned controls and consistent label gaps

#### Scenario: Compare variable bindings independently from message content
- **WHEN** a user chooses side-by-side editing in a send step's variable bindings section
- **THEN** the workbench displays the binding form and a single complete bindings JSON editor in independently scrolling panes, with pointer and keyboard resizing and a double-click reset
- **AND** binding layout and width are retained separately from message layout and width, both sections can be compared simultaneously, and narrow sections temporarily stack the panes
- **AND** form and JSON edits synchronize without an apply action or transient disabled state for valid input; incomplete, duplicate-key or non-object JSON retains the exact draft and last valid form, blocks conflicting form changes and saving, and offers a local reset
- **AND** changing layout or full-screen presentation retains unfinished binding JSON, read-only project resources remain read-only, and edits preserve the rest of the exact scenario source
- **AND** binding entries group the complete readable target path, value type, source variable and removal action in HeroUI cards, while advanced step settings use a compact independent disclosure without changing draft preservation or request renaming behavior

#### Scenario: Group step parameters and compare complete configuration blocks
- **WHEN** a user edits ordinary step parameters or a configuration with a direct JSON editor
- **THEN** related scalar parameters such as request and timeout share a bordered panel with responsive aligned fields, and complete configuration blocks offer stacked and side-by-side layouts with pointer and keyboard resizing, independent scrolling and a double-click reset
- **AND** location generation, initial variables, raw-send request metadata and object or array assertion values each retain their own layout and width, with temporary stacking in narrow containers
- **AND** each block has a single JSON editor covering its complete value; nested fields, objects and arrays remain editable through the form without duplicate child JSON editors
- **AND** valid JSON edits synchronize without an apply action or transient disabling, preserve exact numeric tokens and unknown fields, and keep the source editor mounted when its JSON value changes type
- **AND** incomplete or duplicate-key JSON retains the exact draft and last valid form, blocks conflicting field changes and saving, offers a local reset, and survives layout and full-screen changes; fixed project resources remain read-only

### Requirement: Pinned project bindings
Projects SHALL retain concrete executable configuration and the identity and fixed revision of each selected library resource. Common servers and group-specific targets SHALL support TCP/UDP endpoints; project-local overrides and detached resources SHALL remain supported.

#### Scenario: Mixed transports and custom target
- **WHEN** a project selects a server preset for its common target and groups use TCP and UDP
- **THEN** inheriting groups use the preset's corresponding ports and an explicitly configured independent target remains configurable separately

#### Scenario: Readable generated scenario paths
- **WHEN** a user selects a library scenario that has no existing pinned path for that source revision
- **THEN** its generated path contains a creation-time prefix, a short stable suffix and its revision, with numeric collision handling that preserves existing project resources
- **AND** selecting an already pinned revision reuses its original path, including historical paths, without rewriting references or source IDs

### Requirement: 项目默认服务器按传输协议继承

项目 SHALL 支持主机、TCP 端口和 UDP 端口组成的默认服务器配置，允许仅配置一种端口。每个终端分组 SHALL 明确选择传输协议，并可独立覆盖地址和端口或固定引用其他公共服务器；缺少所需端口时 SHALL 在预检拒绝，不得借用另一协议的端口。

#### Scenario: 双端口继承与独立覆盖
- **WHEN** 用户配置双端口默认服务器并新增或切换 TCP / UDP 分组
- **THEN** 继承分组使用相应端口，独立覆盖和独立公共资源引用保持原有目标
- **AND** 解除公共默认引用后保留两个端口及继承关系，活动运行保持冻结快照

#### Scenario: 旧项目兼容及独立导出
- **WHEN** 宿主读取没有双端口字段的旧项目，或导出新项目为 CLI profile
- **THEN** 旧项目保持既有解析行为，CLI 导出为各分组写入实际连接目标且不增加公共资源库依赖
- **AND** 项目导入导出保留双端口和号段字符串，无需新的 SQLite 结构迁移

#### Scenario: 紧凑的默认配置及行内分组编辑
- **WHEN** 用户打开终端配置并点击分组行
- **THEN** 默认服务器及场景集中在紧凑卡片，分组表展示最终目标与来源，行内编辑区按基础、号段、连接及场景分区
- **AND** 再次点击行或“收起编辑”仅折叠，顶部保存才提交修订，窄窗口及 Web / Desktop 使用相同行为

### Requirement: Explicit updates and frozen execution
Resource edits SHALL leave projects and runs unchanged. The user SHALL be able to inspect changes and explicitly update selected project references using expected project and resource revisions; accepted updates create new project revisions without mutating active or recovery snapshots.

#### Scenario: Selective update with conflict
- **WHEN** a user previews a new resource version for several projects and one project changes before update acceptance
- **THEN** the update rejects the conflicting request without partial project revisions, preserves all running snapshots, and permits a refreshed explicit update

#### Scenario: Inspect source changes in aligned panes
- **WHEN** a user opens a resource-selection comparison or a saved project update preview
- **THEN** Web and Desktop display the same readonly original/new diff with aligned lines, red/green line and inline changes, synchronized scrolling, change navigation and optional wrapping
- **AND** scenario source remains verbatim, identical contents are labeled explicitly, and complex comparisons may mark coarse changes within a bounded search budget without truncating source
- **AND** applying changes still requires the existing whole-update action, without individual chunk acceptance controls

### Requirement: Durable snapshots after deletion and export
Deleting a library item SHALL remove it from new selections while retaining existing project contents. Project export and CLI export SHALL include resolved endpoints and scene texts; importing a project into another account or host SHALL execute independently of the original library.

#### Scenario: Deleted or unavailable origin
- **WHEN** a bound resource is deleted or an exported project is imported into an empty resource library
- **THEN** the project keeps executable concrete data, indicates detached or unavailable origins as applicable, and does not resolve account-local identifiers against another user's library

### Requirement: Validation and compatibility
Server presets SHALL require a valid host and at least one valid transport port. Scenario source SHALL retain exact JSON text and be checked by the shared Rust scenario parser and supported-edition preflight; applying resources SHALL preserve edition checks and project recovery requirements.

#### Scenario: Legacy edition rejects batch position
- **WHEN** a batch-position scenario is assigned to a 2011 group
- **THEN** project preflight rejects the incompatible configuration before opening network endpoints and leaves the prior revision intact
