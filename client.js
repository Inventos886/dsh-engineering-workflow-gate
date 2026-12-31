// dsh-engineering-workflow-gate 浏览器半：工程化入口按钮、设置浮层与会话内工程化页面。
// 只通过 require('react') 获取 React，不依赖任何 DSH 客户端包；服务经 ctx.inject 注入。
window.__ModuleLoader__.load({
  id: 'dsh-engineering-workflow-gate',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'engineering-workflow-gate';
    const INPUT_DOCK_SLOT = 'conversation.input.dock';
    const COMMAND_VIEW_SLOT = 'conversation.chat.commandview';
    const VIEW_SLOT = 'conversation.view';
    const SETTINGS_SLOT = 'settings.section';
    const CONFIG_NAMESPACE = 'engineering-workflow-gate';
    const PROJECTION = 'engineeringWorkflowGate';
    const STAGE_IDS = ['requirements', 'design', 'coding', 'review', 'acceptance'];
    const TRIM_KEYS = ['design', 'coding', 'review'];
    const STAGE_LABEL_KEY = {
      requirements: 'stageRequirements',
      design: 'stageDesign',
      coding: 'stageCoding',
      review: 'stageReview',
      acceptance: 'stageAcceptance',
    };
    const TRIM_LABEL_KEY = {
      design: 'trimDesign',
      coding: 'trimCoding',
      review: 'trimReview',
    };
    const PHASE_LABEL_KEY = {
      alignment: 'phaseAlignment',
      requirements_draft: 'phaseRequirementsDraft',
      requirements_confirmed: 'phaseRequirementsConfirmed',
      design_draft: 'phaseDesignDraft',
      coding: 'phaseCoding',
      reviewing: 'phaseReviewing',
      acceptance: 'phaseAcceptance',
      cancelled: 'phaseCancelled',
      inactive: 'phaseInactive',
    };
    const STAGE_STATUS_KEY = {
      completed: 'stageStatusCompleted',
      current: 'stageStatusCurrent',
      pending: 'stageStatusPending',
    };
    const MAX_CONTENT_PAGES = 40;
    const MAX_CONTENT_LINES = 20000;
    const CONTENT_PAGE_LINES = 5000;
    const META_LINES = 40;
    const EMPTY_CONTENT = { loading: false, text: '', error: '', truncated: false, path: null };
    const DEFAULT_TIMEOUT_SETTINGS = { timeoutEnabled: false, timeoutSeconds: 120, timeoutBehavior: 'recommend' };
    const TIMEOUT_SECONDS_MIN = 1;
    const TIMEOUT_SECONDS_MAX = 300;

    const zh = {
      label: '工程化',
      viewTab: '工程化',
      dockHint: '打开工程化设置',
      hint: '开启后强制加载 engineering-workflow 技能并进入门禁流程；关闭只放开门禁，不裁剪已加载的技能内容。',
      onStatus: '已开启 · {phase}',
      offStatus: '已关闭',
      cancelledStatus: '已取消',
      failed: '操作失败：{message}',
      unavailable: '宿主命令暂不可用',
      commandFailed: '命令失败',
      settingsTitle: '工程化设置',
      enableLabel: '工作流使能',
      trimTitle: '阶段裁剪',
      trimHint: '关闭后自动跳过对应阶段；运行中不可修改。',
      trimLocked: '运行中不可修改裁剪项，请先关闭工作流开关',
      trimDesign: '设计阶段',
      trimCoding: '编码阶段',
      trimReview: '审核阶段',
      cancelWorkflow: '取消工作流',
      cancelHint: '关闭工作流并停留在已取消状态',
      statusLabel: '工作流状态',
      statusOn: '已开启',
      statusOff: '未开启',
      statusCancelled: '已取消',
      currentPhaseLabel: '当前阶段',
      currentTopicLabel: '当前 topic',
      topicPlaceholder: '—',
      stageFlowTitle: '阶段流程',
      stageRequirements: '需求阶段',
      stageDesign: '设计阶段',
      stageCoding: '编码阶段',
      stageReview: '审核阶段',
      stageAcceptance: '验收阶段',
      stageStatusCompleted: '已完成',
      stageStatusCurrent: '当前',
      stageStatusPending: '未进行',
      phaseAlignment: '需求阶段·需求对齐',
      phaseRequirementsDraft: '需求规格草稿',
      phaseRequirementsConfirmed: '需求规格已确认',
      phaseDesignDraft: '设计/实现说明草稿',
      phaseCoding: '编码中',
      phaseReviewing: '代码审查',
      phaseAcceptance: '最终验收',
      phaseInactive: '未开启',
      phaseCancelled: '已取消',
      artifactsTitle: '阶段产物',
      refresh: '刷新',
      loading: '加载中…',
      noArtifacts: '该阶段暂无产物',
      noWorkspace: '当前会话没有工作区目录',
      listFailed: '读取产物失败：{message}',
      selectFile: '请选择产物文件查看内容',
      readFailed: '读取文件失败：{message}',
      filesUnavailable: '工作区文件服务暂不可用',
      truncated: '文件内容过长，仅显示已读取的部分内容。',
      emptyFile: '（空文件）',
      statusDraft: '草稿',
      statusFinal: '定稿',
      openPreview: '用 DSH 预览打开',
      openFailed: '打开预览失败：{message}',
      backToList: '返回列表',
      currentTopicBadge: '当前',
      timeoutHint: '开启后门禁优先使用 DSH 原生 timed ask_user_question 并传入超时秒数。',
      cardSupportHint: '提示：超时时间仅支持 DSH 官方提问卡（ask_user_question），不支持为 Deep PTC 等除官方提问卡以外的提问卡配置超时时间。',
      timeoutEnabledLabel: '启用提问卡超时机制',
      timeoutSecondsLabel: '超时时间（秒）',
      timeoutBehaviorLabel: '超时行为',
      timeoutBehaviorPending: 'pending（官方 timed 语义）',
      timeoutBehaviorRecommend: 'recommend（超时按推荐执行）',
      timeoutSecondsError: '超时时间必须为 1–300 的整数',
      save: '保存',
      saving: '保存中…',
      settingsUnavailable: '配置服务暂不可用',
      settingsReadOnly: '当前配置为只读，无法保存',
      saveFailed: '保存失败：{message}',
      saveRejected: '配置写入被拒绝',
    };
    const en = {
      label: 'Engineering',
      viewTab: 'Engineering',
      dockHint: 'Open engineering settings',
      hint: 'On forces the engineering-workflow skill and enters the gate flow; off only releases the gate and keeps loaded skill content.',
      onStatus: 'On · {phase}',
      offStatus: 'Off',
      cancelledStatus: 'Cancelled',
      failed: 'Action failed: {message}',
      unavailable: 'Host command unavailable',
      commandFailed: 'Command failed',
      settingsTitle: 'Engineering settings',
      enableLabel: 'Workflow enabled',
      trimTitle: 'Stage trimming',
      trimHint: 'Disabled stages are skipped automatically; locked while the workflow is running.',
      trimLocked: 'Stages cannot be changed while running; turn off the workflow first',
      trimDesign: 'Design stage',
      trimCoding: 'Coding stage',
      trimReview: 'Review stage',
      cancelWorkflow: 'Cancel workflow',
      cancelHint: 'Stop the workflow and keep it cancelled',
      statusLabel: 'Workflow status',
      statusOn: 'On',
      statusOff: 'Off',
      statusCancelled: 'Cancelled',
      currentPhaseLabel: 'Current phase',
      currentTopicLabel: 'Current topic',
      topicPlaceholder: '—',
      stageFlowTitle: 'Stage flow',
      stageRequirements: 'Requirements',
      stageDesign: 'Design',
      stageCoding: 'Coding',
      stageReview: 'Review',
      stageAcceptance: 'Acceptance',
      stageStatusCompleted: 'Completed',
      stageStatusCurrent: 'Current',
      stageStatusPending: 'Pending',
      phaseAlignment: 'Requirements · Alignment',
      phaseRequirementsDraft: 'Requirements draft',
      phaseRequirementsConfirmed: 'Requirements confirmed',
      phaseDesignDraft: 'Design draft',
      phaseCoding: 'Coding',
      phaseReviewing: 'Code review',
      phaseAcceptance: 'Acceptance',
      phaseInactive: 'Off',
      phaseCancelled: 'Cancelled',
      artifactsTitle: 'Stage artifacts',
      refresh: 'Refresh',
      loading: 'Loading…',
      noArtifacts: 'No artifacts for this stage',
      noWorkspace: 'This session has no workspace directory',
      listFailed: 'Failed to load artifacts: {message}',
      selectFile: 'Select an artifact to view its content',
      readFailed: 'Failed to read file: {message}',
      filesUnavailable: 'Workspace file service unavailable',
      truncated: 'The file is too long; only content read so far is shown.',
      emptyFile: '(Empty file)',
      statusDraft: 'Draft',
      statusFinal: 'Final',
      openPreview: 'Open in DSH preview',
      openFailed: 'Failed to open preview: {message}',
      backToList: 'Back to list',
      currentTopicBadge: 'Current',
      timeoutHint: 'When enabled, the gate prefers the native timed ask_user_question and passes the timeout seconds.',
      cardSupportHint: 'Note: timeout applies only to the DSH official question card (ask_user_question); setting a timeout is not supported for non-official question cards such as Deep PTC.',
      timeoutEnabledLabel: 'Enable question-card timeout',
      timeoutSecondsLabel: 'Timeout (seconds)',
      timeoutBehaviorLabel: 'Timeout behavior',
      timeoutBehaviorPending: 'pending (official timed semantics)',
      timeoutBehaviorRecommend: 'recommend (apply recommended answer on timeout)',
      timeoutSecondsError: 'Timeout must be an integer between 1 and 300',
      save: 'Save',
      saving: 'Saving…',
      settingsUnavailable: 'Configuration service unavailable',
      settingsReadOnly: 'Configuration is read-only',
      saveFailed: 'Save failed: {message}',
      saveRejected: 'Configuration write was rejected',
    };

    const COMMAND_VIEW_CSS = '[data-chat-flow-kind="command"]:has(.ewfg-command-hidden){display:none!important;}'
      + '.ewfg-command-error{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#c0392b);white-space:pre-wrap;}';

    const CSS = [
      '.ewfg-row{box-sizing:border-box;flex:none;display:flex;align-items:center;justify-content:flex-start;gap:8px;width:100%;margin:0;padding:2px calc(var(--dsh-composer-side-clearance,8px) + 4px) 2px calc(var(--dsh-composer-side-clearance,8px) + max(0px, (100% - var(--dsh-composer-side-clearance,8px) - var(--dsh-composer-side-clearance,8px) - var(--dsh-composer-card-max-width,912px)) / 2) + 4px);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,inherit);}',
      '.ewfg-anchor{position:relative;display:inline-flex;align-items:center;min-width:0;}',
      '.ewfg-trigger{box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:2px 8px;border:1px solid var(--dsw-alias-border-l3,#c9ccd1);border-radius:6px;background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:18px;cursor:pointer;text-align:left;}',
      '.ewfg-trigger:hover{background:var(--dsw-alias-interactive-bg-hover,transparent);}',
      '.ewfg-trigger:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#247bbf));outline-offset:2px;}',
      '.ewfg-trigger:disabled{cursor:default;opacity:.5;}',
      '.ewfg-label{color:var(--dsw-alias-label-secondary,inherit);white-space:nowrap;}',
      '.ewfg-status{color:var(--dsw-alias-label-tertiary,inherit);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
      '.ewfg-status.is-on{color:var(--dsw-alias-brand-primary,inherit);}',
      '.ewfg-status.is-cancelled{color:var(--dsw-alias-state-warn-label,inherit);}',
      '.ewfg-caret{flex:none;font-size:10px;line-height:1;color:var(--dsw-alias-label-tertiary,inherit);}',
      '.ewfg-popover{position:absolute;left:0;bottom:calc(100% + 6px);z-index:30;box-sizing:border-box;width:288px;max-width:calc(100vw - 32px);padding:12px;border:1px solid var(--dsw-alias-border-l3,#c9ccd1);border-radius:10px;background:var(--dsw-alias-bg-layer-2,#fff);color:var(--dsw-alias-label-primary,inherit);box-shadow:0 6px 24px rgba(0,0,0,.18);text-align:left;font-size:12px;line-height:18px;}',
      '.ewfg-pop-title{font-weight:600;font-size:13px;line-height:20px;margin-bottom:8px;}',
      '.ewfg-pop-section{margin-top:10px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l3,#e5e7eb);}',
      '.ewfg-setting-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:28px;padding:2px 0;}',
      '.ewfg-setting-label{color:var(--dsw-alias-label-primary,inherit);}',
      '.ewfg-pop-hint{margin:4px 0 0;color:var(--dsw-alias-label-tertiary,inherit);font-size:11px;line-height:16px;}',
      '.ewfg-locked-hint{color:var(--dsw-alias-state-warn-label,inherit);}',
      '.ewfg-pop-error{margin-top:8px;color:var(--dsw-alias-state-error-primary,#c0392b);font-size:12px;line-height:18px;white-space:pre-wrap;overflow-wrap:anywhere;}',
      '.ewfg-switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l3,#c9ccd1);cursor:pointer;}',
      '.ewfg-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,#247bbf);}',
      '.ewfg-switch:disabled{cursor:default;opacity:.5;}',
      '.ewfg-switch:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#247bbf));outline-offset:2px;}',
      '.ewfg-thumb{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground,#fff);transition:transform 120ms ease;}',
      '.ewfg-switch[aria-checked="false"] .ewfg-thumb{background:var(--dsw-alias-switch-thumb,#fff);}',
      '.ewfg-switch[aria-checked="true"] .ewfg-thumb{transform:translateX(16px);}',
      '.ewfg-cancel-btn{box-sizing:border-box;width:100%;height:30px;padding:0 10px;border:1px solid var(--dsw-alias-state-error-primary,#c0392b);border-radius:6px;background:transparent;color:var(--dsw-alias-state-error-primary,#c0392b);font:inherit;font-size:12px;line-height:18px;cursor:pointer;}',
      '.ewfg-cancel-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger,transparent);}',
      '.ewfg-cancel-btn:disabled{cursor:default;opacity:.45;}',
      '.ewfg-cancel-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#247bbf));outline-offset:2px;}',
      '.ewfg-error{color:var(--dsw-alias-state-error-primary,#c0392b);}',
      '[data-conversation-scroll]:has(.ewfg-view){overflow:hidden!important;}',
      '[data-conversation-scroll]>div:has(.ewfg-view){flex:1 1 0%!important;min-height:0!important;display:flex!important;flex-direction:column!important;overflow:hidden!important;}',
      '[data-conversation-scroll] :has(> [data-slot="conversation.view"] .ewfg-view){flex:1 1 0%!important;min-height:0!important;height:auto!important;max-height:none!important;display:flex!important;flex-direction:column!important;overflow:hidden!important;}',
      '[data-slot="conversation.view"]:has(.ewfg-view){flex:1 1 0%!important;min-height:0!important;height:100%!important;width:100%!important;max-width:none!important;padding:0!important;display:flex!important;flex-direction:column!important;overflow:hidden!important;}',
      '.ewfg-view{box-sizing:border-box;display:flex;flex-direction:column;flex:1 1 auto;min-height:0;height:100%;width:100%;overflow:hidden;container-type:inline-size;container-name:ewfg-view;color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-bg-base,transparent);font-size:13px;line-height:20px;}',
      '.ewfg-cols{display:grid;grid-template-columns:220px 260px minmax(0,1fr);flex:1;min-height:0;overflow:hidden;}',
      '.ewfg-statuscol{box-sizing:border-box;display:flex;flex-direction:column;gap:12px;min-height:0;overflow-y:auto;padding:14px 12px;border-right:1px solid var(--dsw-alias-border-l3,#e5e7eb);}',
      '.ewfg-statusbar{display:flex;flex-direction:column;gap:8px;}',
      '.ewfg-status-row{display:flex;flex-direction:column;gap:2px;min-width:0;}',
      '.ewfg-status-key{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,inherit);}',
      '.ewfg-status-val{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary,inherit);overflow-wrap:anywhere;}',
      '.ewfg-flow-title,.ewfg-col-title{font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-secondary,inherit);}',
      '.ewfg-stage-list{display:flex;flex-direction:column;gap:8px;margin-top:8px;}',
      '.ewfg-stage{box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;padding:8px 10px;border:1.5px solid var(--dsw-alias-border-l3,#c9ccd1);border-radius:8px;background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:18px;text-align:left;cursor:pointer;}',
      '.ewfg-stage:hover{background:var(--dsw-alias-interactive-bg-hover,transparent);}',
      '.ewfg-stage:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#247bbf));outline-offset:2px;}',
      '.ewfg-stage.is-current{border-color:var(--dsw-alias-state-business-primary,#247bbf);}',
      '.ewfg-stage.is-completed{border-color:var(--dsw-alias-state-success-primary,#2e9d5b);}',
      '.ewfg-stage.is-pending{border-color:var(--dsw-alias-border-l3,#c9ccd1);color:var(--dsw-alias-label-secondary,inherit);}',
      '.ewfg-stage.is-selected{background:var(--dsw-alias-interactive-bg-active,rgba(36,123,191,.12));}',
      '.ewfg-stage-dot{box-sizing:border-box;flex:0 0 auto;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-border-l3,#c9ccd1);}',
      '.ewfg-stage.is-current .ewfg-stage-dot{background:var(--dsw-alias-state-business-primary,#247bbf);}',
      '.ewfg-stage.is-completed .ewfg-stage-dot{background:var(--dsw-alias-state-success-primary,#2e9d5b);}',
      '.ewfg-stage.is-pending .ewfg-stage-dot{background:var(--dsw-alias-border-l3,#c9ccd1);}',
      '.ewfg-listcol{box-sizing:border-box;display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--dsw-alias-border-l3,#e5e7eb);}',
      '.ewfg-col-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 12px 8px;}',
      '.ewfg-refresh{box-sizing:border-box;flex:none;height:24px;padding:0 8px;border:1px solid var(--dsw-alias-border-l3,#c9ccd1);border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:11px;line-height:16px;cursor:pointer;}',
      '.ewfg-refresh:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,transparent);}',
      '.ewfg-refresh:disabled{cursor:default;opacity:.45;}',
      '.ewfg-list-body{box-sizing:border-box;flex:1;min-height:0;overflow-y:auto;padding:0 8px 12px;display:flex;flex-direction:column;gap:10px;}',
      '.ewfg-topic-group{display:flex;flex-direction:column;gap:2px;min-width:0;}',
      '.ewfg-topic-head{display:flex;align-items:center;gap:6px;padding:4px 6px 2px;min-width:0;}',
      '.ewfg-topic-name{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,inherit);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.ewfg-topic-current{flex:none;font-size:10px;line-height:14px;padding:0 4px;border-radius:4px;border:1px solid var(--dsw-alias-border-l3,#c9ccd1);color:var(--dsw-alias-state-business-primary,#247bbf);}',
      '.ewfg-file{box-sizing:border-box;display:flex;align-items:flex-start;justify-content:space-between;gap:6px;width:100%;padding:5px 6px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:18px;text-align:left;cursor:pointer;}',
      '.ewfg-file:hover{background:var(--dsw-alias-interactive-bg-hover,transparent);}',
      '.ewfg-file:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#247bbf));outline-offset:1px;}',
      '.ewfg-file.is-selected{background:var(--dsw-alias-interactive-bg-active,rgba(36,123,191,.12));border-color:var(--dsw-alias-border-l3,#c9ccd1);}',
      '.ewfg-file-name{flex:1;min-width:0;overflow-wrap:anywhere;}',
      '.ewfg-badges{display:inline-flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:4px;flex:none;}',
      '.ewfg-badge{display:inline-flex;align-items:center;height:16px;padding:0 4px;border:1px solid var(--dsw-alias-border-l3,#c9ccd1);border-radius:4px;font-size:10px;line-height:14px;color:var(--dsw-alias-label-secondary,inherit);white-space:nowrap;}',
      '.ewfg-badge.is-final{color:var(--dsw-alias-state-success-primary,#2e9d5b);border-color:var(--dsw-alias-state-success-primary,#2e9d5b);}',
      '.ewfg-empty{padding:14px 12px;color:var(--dsw-alias-label-tertiary,inherit);font-size:12px;line-height:18px;overflow-wrap:anywhere;}',
      '.ewfg-contentcol{box-sizing:border-box;display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;overflow:hidden;}',
      '.ewfg-content-head{flex:none;display:flex;flex-direction:column;gap:6px;padding:12px 14px;border-bottom:1px solid var(--dsw-alias-border-l3,#e5e7eb);}',
      '.ewfg-content-title-row{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;}',
      '.ewfg-content-title-wrap{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1;}',
      '.ewfg-content-name{font-weight:600;font-size:13px;line-height:20px;overflow-wrap:anywhere;}',
      '.ewfg-content-meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,inherit);}',
      '.ewfg-content-actions{display:flex;align-items:center;gap:6px;flex:none;flex-wrap:wrap;justify-content:flex-end;}',
      '.ewfg-btn{box-sizing:border-box;height:26px;padding:0 8px;border:1px solid var(--dsw-alias-border-l3,#c9ccd1);border-radius:5px;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:11px;line-height:16px;white-space:nowrap;cursor:pointer;}',
      '.ewfg-btn:hover{background:var(--dsw-alias-interactive-bg-hover,transparent);}',
      '.ewfg-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#247bbf));outline-offset:2px;}',
      '.ewfg-back{display:none;}',
      '.ewfg-inline-error{color:var(--dsw-alias-state-error-primary,#c0392b);font-size:11px;line-height:16px;white-space:pre-wrap;overflow-wrap:anywhere;}',
      '.ewfg-notice{margin-bottom:10px;padding:6px 8px;border-radius:6px;border:1px solid var(--dsw-alias-state-warn-primary,#c98a00);background:var(--dsw-alias-state-warn-tertiary,transparent);color:var(--dsw-alias-state-warn-label,inherit);font-size:11px;line-height:16px;}',
      '.ewfg-content-body{box-sizing:border-box;flex:1;min-height:0;overflow-y:auto;padding:14px;}',
      '.ewfg-md-heading{margin:14px 0 6px;font-weight:600;color:var(--dsw-alias-label-primary,inherit);line-height:1.4;}',
      '.ewfg-md h1{font-size:20px;}',
      '.ewfg-md h2{font-size:17px;}',
      '.ewfg-md h3{font-size:15px;}',
      '.ewfg-md h4,.ewfg-md h5,.ewfg-md h6{font-size:13px;}',
      '.ewfg-md-p{margin:0 0 10px;overflow-wrap:anywhere;}',
      '.ewfg-md-list{margin:0 0 10px;padding-left:22px;}',
      '.ewfg-md-list li{margin:2px 0;overflow-wrap:anywhere;}',
      '.ewfg-md-quote{margin:0 0 10px;padding:2px 10px;border-left:3px solid var(--dsw-alias-border-l3,#c9ccd1);color:var(--dsw-alias-label-secondary,inherit);}',
      '.ewfg-md-hr{margin:12px 0;border:0;border-top:1px solid var(--dsw-alias-border-l3,#e5e7eb);}',
      '.ewfg-md-inline-code{padding:1px 4px;border-radius:4px;background:var(--dsw-alias-bg-layer-1,#f3f4f6);font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:12px;}',
      '.ewfg-md-pre{margin:0 0 10px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l3,#e5e7eb);border-radius:6px;background:var(--dsw-alias-bg-layer-1,#f6f7f9);overflow-x:auto;}',
      '.ewfg-md-code{font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:12px;line-height:18px;white-space:pre;}',
      '.ewfg-md strong{font-weight:600;}',
      '.ewfg-md-table-wrap{margin:0 0 10px;max-width:100%;overflow-x:auto;}',
      '.ewfg-md-table{border-collapse:collapse;width:100%;font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary,inherit);}',
      '.ewfg-md-table th,.ewfg-md-table td{border:1px solid var(--dsw-alias-border-l3,#e5e7eb);padding:6px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere;}',
      '.ewfg-md-table th{font-weight:600;background:var(--dsw-alias-bg-layer-1,#f6f7f9);}',
      '@media (max-width:760px){.ewfg-view{overflow-y:auto;}.ewfg-cols{display:flex;flex-direction:column;overflow:visible;min-height:auto;}.ewfg-statuscol{flex:none;overflow:visible;border-right:0;border-bottom:1px solid var(--dsw-alias-border-l3,#e5e7eb);}.ewfg-listcol{flex:none;min-height:auto;border-right:0;}.ewfg-list-body{overflow:visible;}.ewfg-contentcol{min-height:auto;overflow:visible;}.ewfg-content-body{overflow:visible;}.ewfg-cols[data-has-file="false"] .ewfg-contentcol{display:none;}.ewfg-cols[data-has-file="true"] .ewfg-listcol{display:none;}.ewfg-back{display:inline-flex;}}',
      // 右侧栏打开时页面容器变窄（视口宽度仍可能大于 760px），用容器查询同样切换为窄屏互斥布局，避免内容列被压成细条。
      '@container ewfg-view (max-width:760px){.ewfg-cols{display:flex;flex-direction:column;overflow-y:auto;min-height:0;}.ewfg-statuscol{flex:none;overflow:visible;border-right:0;border-bottom:1px solid var(--dsw-alias-border-l3,#e5e7eb);}.ewfg-listcol{flex:none;min-height:auto;border-right:0;}.ewfg-list-body{overflow:visible;}.ewfg-contentcol{min-height:auto;overflow:visible;}.ewfg-content-body{overflow:visible;}.ewfg-cols[data-has-file="false"] .ewfg-contentcol{display:none;}.ewfg-cols[data-has-file="true"] .ewfg-listcol{display:none;}.ewfg-back{display:inline-flex;}}',
      '.ewfg-settings{box-sizing:border-box;display:flex;flex-direction:column;gap:12px;max-width:560px;padding:4px 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary,inherit);}',
      '.ewfg-settings-title{font-weight:600;font-size:14px;line-height:22px;}',
      '.ewfg-settings-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:30px;}',
      '.ewfg-settings-label{color:var(--dsw-alias-label-primary,inherit);}',
      '.ewfg-settings-input{box-sizing:border-box;width:96px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l3,#c9ccd1);border-radius:6px;background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,inherit);font:inherit;}',
      '.ewfg-settings-select{box-sizing:border-box;min-width:180px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l3,#c9ccd1);border-radius:6px;background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,inherit);font:inherit;}',
      '.ewfg-settings-input:disabled,.ewfg-settings-select:disabled{opacity:.55;}',
      '.ewfg-settings-btn{box-sizing:border-box;height:30px;padding:0 14px;border:1px solid var(--dsw-alias-border-l3,#c9ccd1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:18px;cursor:pointer;}',
      '.ewfg-settings-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,transparent);}',
      '.ewfg-settings-btn:disabled{cursor:default;opacity:.45;}',
      '.ewfg-settings-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#247bbf));outline-offset:2px;}',
      '.ewfg-settings-actions{display:flex;align-items:center;gap:8px;}',
      '.ewfg-settings-hint{margin:0;color:var(--dsw-alias-label-tertiary,inherit);font-size:12px;line-height:18px;overflow-wrap:anywhere;}',
      '.ewfg-settings-error{color:var(--dsw-alias-state-error-primary,#c0392b);font-size:12px;line-height:18px;white-space:pre-wrap;overflow-wrap:anywhere;}',
      '.ewfg-settings-warn{color:var(--dsw-alias-state-warn-label,#b45309);font-size:12px;line-height:18px;overflow-wrap:anywhere;}',
    ].join('');

    function fallbackT(key, vars) {
      const raw = Object.prototype.hasOwnProperty.call(zh, key) ? zh[key] : String(key);
      if (vars === undefined || vars === null) return raw;
      return raw.replace(/\{(\w+)\}/g, function replaceVar(_whole, name) {
        return vars[name] === undefined || vars[name] === null ? '' : String(vars[name]);
      });
    }

    function errorText(result) {
      if (!result) return '';
      if (result.ok === false) return result.error && result.error.message !== undefined ? result.error.message : JSON.stringify(result.error || '');
      const outcome = result.value && result.value.result !== undefined ? result.value.result : result.value;
      if (outcome && outcome.kind === 'error') return outcome.text || '';
      return '';
    }

    function remoteErrorMessage(error) {
      if (!error) return 'unknown error';
      if (typeof error === 'string') return error;
      if (typeof error.message === 'string' && error.message !== '') return error.message;
      if (typeof error.code === 'string' && error.code !== '') return error.code;
      try { return JSON.stringify(error); } catch (_error) { return String(error); }
    }

    function isNotFoundError(error) {
      return !!(error && (error.code === 'workspace-file/not-found' || error.code === 'not-found'));
    }

    function readConfigFormSnapshot(form) {
      if (!form || typeof form !== 'object') return null;
      try {
        if (typeof form.getSnapshot === 'function') {
          const snapshot = form.getSnapshot();
          if (snapshot && typeof snapshot === 'object') return snapshot;
        }
      } catch (_error) { /* 读取快照失败按不可用处理 */ }
      if (form.snapshot && typeof form.snapshot === 'object') return form.snapshot;
      if (typeof form.status === 'string' || form.value !== undefined || form.revision !== undefined || form.writable !== undefined) return form;
      return null;
    }

    function resolveSubscribedSnapshot(next, form) {
      if (next && typeof next === 'object' && (next.status !== undefined || next.value !== undefined || next.revision !== undefined || next.writable !== undefined)) return next;
      return readConfigFormSnapshot(form);
    }

    function parseTimeoutSecondsInput(raw) {
      if (typeof raw === 'number') {
        return Number.isSafeInteger(raw) && raw >= TIMEOUT_SECONDS_MIN && raw <= TIMEOUT_SECONDS_MAX ? raw : null;
      }
      const text = raw === undefined || raw === null ? '' : String(raw).trim();
      if (!/^[0-9]+$/.test(text)) return null;
      const value = Number(text);
      if (!Number.isSafeInteger(value) || value < TIMEOUT_SECONDS_MIN || value > TIMEOUT_SECONDS_MAX) return null;
      return value;
    }

    function normalizeSavedSettings(value) {
      const raw = value && typeof value === 'object' ? value : {};
      const seconds = parseTimeoutSecondsInput(raw.timeoutSeconds);
      return {
        timeoutEnabled: raw.timeoutEnabled === true,
        timeoutSeconds: seconds === null ? DEFAULT_TIMEOUT_SETTINGS.timeoutSeconds : seconds,
        timeoutBehavior: raw.timeoutBehavior === 'pending' || raw.timeoutBehavior === 'recommend' ? raw.timeoutBehavior : DEFAULT_TIMEOUT_SETTINGS.timeoutBehavior,
      };
    }

    function settingsDraftFromValue(value) {
      const saved = normalizeSavedSettings(value);
      return {
        timeoutEnabled: saved.timeoutEnabled,
        timeoutSeconds: String(saved.timeoutSeconds),
        timeoutBehavior: saved.timeoutBehavior,
      };
    }

    function safeProjectionValue(useProjection) {
      if (typeof useProjection !== 'function') return undefined;
      try { return useProjection(PROJECTION); } catch (_error) { return undefined; }
    }

    function selectCwd(session) {
      return session ? session.cwd : undefined;
    }

    function safeCwd(useSession) {
      if (typeof useSession !== 'function') return undefined;
      try {
        const value = useSession(selectCwd);
        return typeof value === 'string' && value !== '' ? value : undefined;
      } catch (_error) {
        return undefined;
      }
    }

    function stageEnabled(trim, stage) {
      const normalized = trim || {};
      if (stage === 'design') return normalized.design !== false;
      if (stage === 'coding') return normalized.coding !== false;
      if (stage === 'review') return normalized.review !== false;
      return stage === 'requirements' || stage === 'acceptance';
    }

    function normalizeTrim(view) {
      const raw = view && typeof view.trim === 'object' && view.trim !== null ? view.trim : {};
      return {
        design: raw.design !== false,
        coding: raw.coding !== false,
        review: raw.review !== false,
      };
    }

    function fallbackStages(trim) {
      return STAGE_IDS.filter(function enabled(id) { return stageEnabled(trim, id); }).map(function stage(id) {
        return { id: id, status: 'pending' };
      });
    }

    function normalizeView(raw) {
      const view = raw && typeof raw === 'object' ? raw : {};
      const trim = normalizeTrim(view);
      let stages;
      if (Array.isArray(view.stages)) {
        stages = view.stages.filter(function valid(stage) {
          return stage && STAGE_IDS.indexOf(stage.id) !== -1 && stageEnabled(trim, stage.id);
        }).map(function mapStage(stage) {
          const status = stage.status === 'completed' || stage.status === 'current' ? stage.status : 'pending';
          return { id: stage.id, status: status };
        });
      } else {
        stages = fallbackStages(trim);
      }
      return {
        active: view.active === true,
        phase: typeof view.phase === 'string' && view.phase !== '' ? view.phase : 'inactive',
        phaseLabel: typeof view.phaseLabel === 'string' ? view.phaseLabel : '',
        skillLoaded: view.skillLoaded === true,
        topic: typeof view.topic === 'string' ? view.topic : '',
        workflowSeq: typeof view.workflowSeq === 'number' && Number.isInteger(view.workflowSeq) && view.workflowSeq >= 0 ? view.workflowSeq : 0,
        trim: trim,
        stages: stages,
      };
    }

    function workflowStatusKind(view) {
      if (view.active === true && view.phase !== 'cancelled') return 'on';
      if (view.phase === 'cancelled') return 'cancelled';
      return 'off';
    }

    function workflowStatusText(view, tr) {
      const kind = workflowStatusKind(view);
      if (kind === 'on') return tr('statusOn');
      if (kind === 'cancelled') return tr('statusCancelled');
      return tr('statusOff');
    }

    function phaseText(view, tr) {
      if (view.phase === 'inactive') return tr('phaseInactive');
      if (view.phase === 'cancelled') return tr('phaseCancelled');
      const key = PHASE_LABEL_KEY[view.phase];
      if (key) return tr(key);
      return view.phaseLabel || view.phase || '';
    }

    function stageLabel(stage, tr) {
      const key = STAGE_LABEL_KEY[stage];
      return key ? tr(key) : String(stage || '');
    }

    function stageStatusLabel(status, tr) {
      const key = STAGE_STATUS_KEY[status];
      return key ? tr(key) : String(status || '');
    }

    function statusBadgeText(status, tr) {
      if (status === '草稿') return tr('statusDraft');
      if (status === '定稿') return tr('statusFinal');
      return status ? String(status) : '';
    }

    function currentStageId(stages) {
      for (let index = 0; index < stages.length; index += 1) {
        if (stages[index].status === 'current') return stages[index].id;
      }
      return null;
    }

    function escapeRegExp(text) {
      return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function classifyArtifact(topic, fileName) {
      if (typeof topic !== 'string' || topic === '' || typeof fileName !== 'string') return null;
      const escaped = escapeRegExp(topic);
      if (new RegExp('^requirements-' + escaped + '\\.md$').test(fileName)) {
        return { stage: 'requirements', designNumber: null };
      }
      const design = new RegExp('^design-' + escaped + '-(\\d{2,})\\.md$').exec(fileName);
      if (design) return { stage: 'design', designNumber: Number(design[1]) };
      if (new RegExp('^coding-' + escaped + '\\.md$').test(fileName)) {
        return { stage: 'coding', designNumber: null };
      }
      if (new RegExp('^review-' + escaped + '\\.md$').test(fileName)) {
        return { stage: 'review', designNumber: null };
      }
      if (new RegExp('^verification-' + escaped + '\\.md$').test(fileName)) {
        return { stage: 'acceptance', designNumber: null };
      }
      return null;
    }

    function stripMetaLine(line) {
      let text = String(line === undefined || line === null ? '' : line).replace(/^\uFEFF/, '').trimStart();
      for (let step = 0; step < 4; step += 1) {
        const next = text.replace(/^(?:[-*+]\s+|\d+[.)]\s+|>\s*)/, '');
        if (next === text) break;
        text = next;
      }
      return text.replace(/[`*]/g, '');
    }

    function parseMetadata(text) {
      const result = { status: null, version: null };
      const lines = String(text === undefined || text === null ? '' : text).split(/\r?\n/).slice(0, META_LINES);
      for (let index = 0; index < lines.length; index += 1) {
        const line = stripMetaLine(lines[index]);
        if (result.status === null) {
          const statusMatch = /状态\s*[:：]\s*(草稿|定稿)/.exec(line);
          if (statusMatch) result.status = statusMatch[1];
        }
        if (result.version === null) {
          const versionMatch = /版本(?:号)?\s*[:：]\s*([Vv](?:1|2))(?!\d)/.exec(line);
          if (versionMatch) result.version = 'V' + versionMatch[1].slice(1);
        }
        if (result.status !== null && result.version !== null) break;
      }
      return result;
    }

    function compareText(left, right) {
      if (left < right) return -1;
      if (left > right) return 1;
      return 0;
    }

    function compareArtifacts(left, right) {
      const leftNumber = typeof left.designNumber === 'number' ? left.designNumber : null;
      const rightNumber = typeof right.designNumber === 'number' ? right.designNumber : null;
      if (leftNumber !== null && rightNumber !== null && leftNumber !== rightNumber) return leftNumber - rightNumber;
      if (leftNumber !== null && rightNumber === null) return -1;
      if (leftNumber === null && rightNumber !== null) return 1;
      return compareText(left.name, right.name);
    }

    function filterArtifacts(artifacts, stage, trim) {
      if (!Array.isArray(artifacts)) return [];
      if (!stageEnabled(trim, stage)) return [];
      return artifacts.filter(function sameStage(artifact) {
        return artifact && artifact.stage === stage;
      });
    }

    function groupArtifacts(artifacts, currentTopic) {
      const map = new Map();
      const list = Array.isArray(artifacts) ? artifacts : [];
      for (let index = 0; index < list.length; index += 1) {
        const artifact = list[index];
        if (!artifact || typeof artifact.topic !== 'string') continue;
        if (!map.has(artifact.topic)) map.set(artifact.topic, []);
        map.get(artifact.topic).push(artifact);
      }
      const topics = Array.from(map.keys());
      topics.sort(function topicOrder(left, right) {
        const leftCurrent = left === currentTopic ? 0 : 1;
        const rightCurrent = right === currentTopic ? 0 : 1;
        if (leftCurrent !== rightCurrent) return leftCurrent - rightCurrent;
        return compareText(left, right);
      });
      return topics.map(function makeGroup(topic) {
        const items = map.get(topic).slice().sort(compareArtifacts);
        return { topic: topic, current: topic === currentTopic, items: items };
      });
    }

    function joinHostPath(base) {
      const first = String(base === undefined || base === null ? '' : base);
      const rest = Array.prototype.slice.call(arguments, 1);
      if (first === '') return rest.map(function stringify(part) { return String(part === undefined || part === null ? '' : part); }).join('/');
      const sep = first.indexOf('\\') !== -1 && first.indexOf('/') === -1 ? '\\' : '/';
      const segments = [first.replace(/[\\/]+$/, '')];
      for (let index = 0; index < rest.length; index += 1) {
        const part = String(rest[index] === undefined || rest[index] === null ? '' : rest[index]).replace(/^[\\/]+/, '').replace(/[\\/]+$/, '');
        if (part !== '') segments.push(part);
      }
      return segments.join(sep);
    }

    function encodeAddressSegment(segment) {
      return encodeURIComponent(String(segment)).replace(/%3A/gi, ':');
    }

    function encodeAddressPath(path) {
      return String(path).split('/').map(encodeAddressSegment).join('/');
    }

    function sessionFileAddress(sessionId, absolutePath) {
      const normalized = String(absolutePath === undefined || absolutePath === null ? '' : absolutePath).replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
      return 'dsh-resource://file/session/' + encodeAddressSegment(sessionId) + '/' + encodeAddressPath(normalized);
    }

    async function listDirectory(workspaceFiles, sessionId, path, signal) {
      const result = await workspaceFiles.list(sessionId, { path: path }, signal);
      if (!result || result.ok !== true) {
        const error = result && result.ok === false ? result.error : undefined;
        if (isNotFoundError(error)) return [];
        throw new Error(remoteErrorMessage(error));
      }
      const entries = result.value && Array.isArray(result.value.entries) ? result.value.entries : [];
      return entries;
    }

    async function loadArtifactIndex(workspaceFiles, sessionId, cwd, signal) {
      if (!workspaceFiles || typeof workspaceFiles.list !== 'function' || typeof workspaceFiles.read !== 'function') {
        throw new Error('workspace files service unavailable');
      }
      const rootPath = joinHostPath(cwd, '.engineering-workflow');
      const rootEntries = await listDirectory(workspaceFiles, sessionId, rootPath, signal);
      const topics = rootEntries.filter(function isTopicDirectory(entry) {
        return entry && entry.type === 'directory' && entry.name !== '.' && entry.name !== '..';
      }).map(function topicName(entry) { return entry.name; });
      const topicResults = await Promise.all(topics.map(async function loadTopic(topic) {
        const entries = await listDirectory(workspaceFiles, sessionId, joinHostPath(rootPath, topic), signal);
        const matched = [];
        for (let index = 0; index < entries.length; index += 1) {
          const entry = entries[index];
          if (!entry || entry.type !== 'file') continue;
          const info = classifyArtifact(topic, entry.name);
          if (!info) continue;
          matched.push({
            topic: topic,
            name: entry.name,
            stage: info.stage,
            designNumber: info.designNumber,
            path: joinHostPath(rootPath, topic, entry.name),
            status: null,
            version: null,
          });
        }
        return Promise.all(matched.map(async function readMeta(artifact) {
          try {
            const result = await workspaceFiles.read(sessionId, { path: artifact.path }, { offset: 1, limit: META_LINES }, signal);
            if (result && result.ok === true) {
              const meta = parseMetadata(result.value ? result.value.text : '');
              return Object.assign({}, artifact, { status: meta.status, version: meta.version });
            }
          } catch (reason) {
            if (signal && signal.aborted) throw reason;
            if (reason && (reason.name === 'AbortError' || reason.code === 'ABORT_ERR')) throw reason;
          }
          return artifact;
        }));
      }));
      const artifacts = [];
      for (let index = 0; index < topicResults.length; index += 1) {
        const group = topicResults[index];
        for (let inner = 0; inner < group.length; inner += 1) artifacts.push(group[inner]);
      }
      return artifacts;
    }

    async function readAllContent(workspaceFiles, sessionId, filePath, signal) {
      if (!workspaceFiles || typeof workspaceFiles.read !== 'function') {
        throw new Error('workspace files service unavailable');
      }
      const pages = [];
      let offset = 1;
      let totalLines = 0;
      let pageCount = 0;
      let eof = false;
      let guard = 0;
      while (!eof && pageCount < MAX_CONTENT_PAGES && totalLines < MAX_CONTENT_LINES && guard < MAX_CONTENT_PAGES + 2) {
        guard += 1;
        const remaining = MAX_CONTENT_LINES - totalLines;
        if (remaining <= 0) break;
        const limit = Math.min(CONTENT_PAGE_LINES, remaining);
        const result = await workspaceFiles.read(sessionId, { path: filePath }, { offset: offset, limit: limit }, signal);
        if (!result || result.ok !== true) {
          const error = result && result.ok === false ? result.error : undefined;
          throw new Error(remoteErrorMessage(error));
        }
        const value = result.value || {};
        const text = typeof value.text === 'string' ? value.text : '';
        let lines = typeof value.lines === 'number' && Number.isFinite(value.lines) ? Math.max(0, Math.floor(value.lines)) : (text === '' ? 0 : text.split('\n').length);
        if (lines > 0) {
          pages.push(text);
          totalLines += lines;
          offset += lines;
        } else if (text !== '') {
          lines = 1;
          pages.push(text);
          totalLines += 1;
          offset += 1;
        }
        pageCount += 1;
        eof = value.eof === true;
        if (!eof && lines === 0) break;
      }
      return { text: pages.join('\n'), truncated: !eof, lines: totalLines, pages: pageCount };
    }

    function parseInlineTokens(text) {
      const input = String(text === undefined || text === null ? '' : text);
      const tokens = [];
      let buffer = '';
      let index = 0;
      const flush = function flush() {
        if (buffer !== '') {
          tokens.push({ type: 'text', text: buffer });
          buffer = '';
        }
      };
      while (index < input.length) {
        const ch = input.charAt(index);
        if (ch === '`') {
          const end = input.indexOf('`', index + 1);
          if (end > index + 1) {
            flush();
            tokens.push({ type: 'code', text: input.slice(index + 1, end) });
            index = end + 1;
            continue;
          }
        }
        if (ch === '*' && input.charAt(index + 1) === '*') {
          const end = input.indexOf('**', index + 2);
          if (end > index + 2) {
            flush();
            tokens.push({ type: 'strong', text: input.slice(index + 2, end) });
            index = end + 2;
            continue;
          }
        }
        if (ch === '_' && input.charAt(index + 1) === '_') {
          const end = input.indexOf('__', index + 2);
          if (end > index + 2) {
            flush();
            tokens.push({ type: 'strong', text: input.slice(index + 2, end) });
            index = end + 2;
            continue;
          }
        }
        buffer += ch;
        index += 1;
      }
      flush();
      return tokens;
    }

    function renderInline(text, keyPrefix, nodes) {
      const tokens = parseInlineTokens(text);
      for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index];
        const key = keyPrefix + '-' + index;
        if (token.type === 'code') {
          nodes.push(h('code', { key: key, className: 'ewfg-md-inline-code' }, token.text));
        } else if (token.type === 'strong') {
          const children = [];
          renderInline(token.text, key + '-s', children);
          nodes.push(h('strong', { key: key }, children));
        } else {
          nodes.push(token.text);
        }
      }
      return nodes;
    }

    // 按表格行拆分单元格：支持首尾可选竖线、\| 转义，以及行内代码中的竖线不拆分。
    function splitTableRow(line) {
      const text = String(line === undefined || line === null ? '' : line).trim();
      const cells = [];
      let current = '';
      let index = text.charAt(0) === '|' ? 1 : 0;
      let inCode = false;
      let ended = false;
      while (index < text.length) {
        const ch = text.charAt(index);
        if (ch === '\\' && text.charAt(index + 1) === '|') {
          current += '|';
          index += 2;
          continue;
        }
        if (ch === '`') {
          inCode = !inCode;
          current += ch;
          index += 1;
          continue;
        }
        if (ch === '|' && !inCode) {
          if (/^\s*$/.test(text.slice(index + 1))) {
            cells.push(current.trim());
            ended = true;
            break;
          }
          cells.push(current.trim());
          current = '';
          index += 1;
          continue;
        }
        current += ch;
        index += 1;
      }
      if (!ended) cells.push(current.trim());
      return cells;
    }

    // 解析表格分隔行（| --- | :---: | ---: |），返回各列对齐方式；不是合法分隔行时返回 null。
    function parseTableAlignments(line) {
      if (typeof line !== 'string' || line.indexOf('-') === -1) return null;
      const cells = splitTableRow(line);
      if (cells.length === 0) return null;
      const aligns = [];
      for (let index = 0; index < cells.length; index += 1) {
        const cell = cells[index];
        if (!/^:?-+:?$/.test(cell)) return null;
        if (cell.charAt(0) === ':' && cell.charAt(cell.length - 1) === ':') aligns.push('center');
        else if (cell.charAt(cell.length - 1) === ':') aligns.push('right');
        else if (cell.charAt(0) === ':') aligns.push('left');
        else aligns.push(null);
      }
      return aligns;
    }

    // 在 index 处尝试识别 GFM 表格：表头行含竖线且下一行为列数一致的分隔行。
    function parseTableAt(lines, index) {
      if (index + 1 >= lines.length) return null;
      const headerLine = lines[index];
      if (typeof headerLine !== 'string' || headerLine.indexOf('|') === -1) return null;
      const header = splitTableRow(headerLine);
      if (header.length === 0) return null;
      const align = parseTableAlignments(lines[index + 1]);
      if (align === null || align.length !== header.length) return null;
      const rows = [];
      let cursor = index + 2;
      while (cursor < lines.length && !/^\s*$/.test(lines[cursor]) && lines[cursor].indexOf('|') !== -1) {
        const cells = splitTableRow(lines[cursor]);
        while (cells.length < header.length) cells.push('');
        rows.push(cells.slice(0, header.length));
        cursor += 1;
      }
      return { block: { type: 'table', align: align, header: header, rows: rows }, nextIndex: cursor };
    }
    function isMarkdownBlockStart(line) {
      return /^\s{0,3}(?:#{1,6}\s+|```|~~~|>\s?|[-*+]\s+|\d+[.)]\s+)/.test(line)
        || /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line);
    }

    function parseMarkdown(text) {
      const lines = String(text === undefined || text === null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
      const blocks = [];
      let index = 0;
      while (index < lines.length) {
        const line = lines[index];
        if (/^\s*$/.test(line)) {
          index += 1;
          continue;
        }
        const fence = /^\s{0,3}(`{3,}|~{3,})\s*([A-Za-z0-9_+-]*)\s*$/.exec(line);
        if (fence) {
          const marker = fence[1].charAt(0);
          const fenceLength = fence[1].length;
          const closePattern = new RegExp('^\\s{0,3}' + (marker === '`' ? '`' : '~') + '{' + fenceLength + ',}\\s*$');
          index += 1;
          const codeLines = [];
          while (index < lines.length && !closePattern.test(lines[index])) {
            codeLines.push(lines[index]);
            index += 1;
          }
          if (index < lines.length) index += 1;
          blocks.push({ type: 'code', lang: fence[2] || '', text: codeLines.join('\n') });
          continue;
        }
        if (/^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
          blocks.push({ type: 'hr' });
          index += 1;
          continue;
        }
        const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
        if (heading) {
          blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] });
          index += 1;
          continue;
        }
        if (/^\s{0,3}>\s?/.test(line)) {
          const quoteLines = [];
          while (index < lines.length && /^\s{0,3}>\s?/.test(lines[index])) {
            quoteLines.push(lines[index].replace(/^\s{0,3}>\s?/, ''));
            index += 1;
          }
          blocks.push({ type: 'quote', blocks: parseMarkdown(quoteLines.join('\n')) });
          continue;
        }
        if (/^\s{0,3}[-*+]\s+/.test(line)) {
          const items = [];
          while (index < lines.length) {
            const match = /^\s{0,3}[-*+]\s+(.*)$/.exec(lines[index]);
            if (!match) break;
            items.push(match[1]);
            index += 1;
          }
          blocks.push({ type: 'ul', items: items });
          continue;
        }
        if (/^\s{0,3}\d+[.)]\s+/.test(line)) {
          const items = [];
          while (index < lines.length) {
            const match = /^\s{0,3}\d+[.)]\s+(.*)$/.exec(lines[index]);
            if (!match) break;
            items.push(match[1]);
            index += 1;
          }
          blocks.push({ type: 'ol', items: items });
          continue;
        }
        const table = parseTableAt(lines, index);
        if (table !== null) {
          blocks.push(table.block);
          index = table.nextIndex;
          continue;
        }
        const paragraphLines = [];
        while (index < lines.length && !/^\s*$/.test(lines[index]) && !isMarkdownBlockStart(lines[index]) && parseTableAt(lines, index) === null) {
          paragraphLines.push(lines[index]);
          index += 1;
        }
        if (paragraphLines.length === 0) {
          paragraphLines.push(lines[index]);
          index += 1;
        }
        blocks.push({ type: 'paragraph', lines: paragraphLines });
      }
      return blocks;
    }

    function renderMarkdownBlocks(blocks, keyPrefix) {
      const nodes = [];
      for (let index = 0; index < blocks.length; index += 1) {
        const block = blocks[index];
        const key = keyPrefix + '-' + index;
        if (block.type === 'heading') {
          const level = Math.min(6, Math.max(1, block.level));
          const children = [];
          renderInline(block.text, key + '-i', children);
          nodes.push(h('h' + level, { key: key, className: 'ewfg-md-heading' }, children));
        } else if (block.type === 'paragraph') {
          const children = [];
          for (let lineIndex = 0; lineIndex < block.lines.length; lineIndex += 1) {
            if (lineIndex > 0) children.push(h('br', { key: key + '-br-' + lineIndex }));
            renderInline(block.lines[lineIndex], key + '-l' + lineIndex, children);
          }
          nodes.push(h('p', { key: key, className: 'ewfg-md-p' }, children));
        } else if (block.type === 'ul' || block.type === 'ol') {
          const items = [];
          for (let itemIndex = 0; itemIndex < block.items.length; itemIndex += 1) {
            const itemChildren = [];
            renderInline(block.items[itemIndex], key + '-li' + itemIndex, itemChildren);
            items.push(h('li', { key: key + '-li-' + itemIndex }, itemChildren));
          }
          nodes.push(h(block.type, { key: key, className: 'ewfg-md-list' }, items));
        } else if (block.type === 'quote') {
          nodes.push(h('blockquote', { key: key, className: 'ewfg-md-quote' }, renderMarkdownBlocks(block.blocks, key + '-q')));
        } else if (block.type === 'table') {
          const alignStyle = function tableAlignStyle(value) {
            if (value === 'center') return { textAlign: 'center' };
            if (value === 'right') return { textAlign: 'right' };
            return undefined;
          };
          const headCells = [];
          for (let col = 0; col < block.header.length; col += 1) {
            const cellChildren = [];
            renderInline(block.header[col], key + '-th' + col, cellChildren);
            headCells.push(h('th', { key: key + '-th-' + col, style: alignStyle(block.align[col]) }, cellChildren));
          }
          const bodyRows = [];
          for (let row = 0; row < block.rows.length; row += 1) {
            const cells = [];
            for (let col = 0; col < block.header.length; col += 1) {
              const cellChildren = [];
              renderInline(block.rows[row][col], key + '-td' + row + '-' + col, cellChildren);
              cells.push(h('td', { key: key + '-td-' + row + '-' + col, style: alignStyle(block.align[col]) }, cellChildren));
            }
            bodyRows.push(h('tr', { key: key + '-tr-' + row }, cells));
          }
          nodes.push(h('div', { key: key, className: 'ewfg-md-table-wrap' },
            h('table', { className: 'ewfg-md-table' },
              h('thead', {}, h('tr', {}, headCells)),
              h('tbody', {}, bodyRows)
            )
          ));
        } else if (block.type === 'code') {
          const lang = String(block.lang || '').replace(/[^A-Za-z0-9_+-]/g, '');
          nodes.push(h('pre', { key: key, className: 'ewfg-md-pre' },
            h('code', { className: lang ? 'ewfg-md-code language-' + lang : 'ewfg-md-code' }, block.text)));
        } else if (block.type === 'hr') {
          nodes.push(h('hr', { key: key, className: 'ewfg-md-hr' }));
        }
      }
      return nodes;
    }

    function renderMarkdown(text) {
      return renderMarkdownBlocks(parseMarkdown(text), 'md');
    }

    function renderSwitch(props) {
      const extra = props.extraProps || {};
      const attributes = {
        type: 'button',
        role: 'switch',
        'aria-checked': props.checked === true,
        'aria-label': props.label,
        className: props.className || 'ewfg-switch',
        disabled: props.disabled === true,
        onClick: props.onClick || function noop() {},
      };
      const keys = Object.keys(extra);
      for (let index = 0; index < keys.length; index += 1) attributes[keys[index]] = extra[keys[index]];
      return h('button', attributes, h('span', { className: 'ewfg-thumb', 'aria-hidden': 'true' }));
    }

    function GateDock(props) {
      const tr = typeof props.t === 'function' ? props.t : fallbackT;
      const rawView = safeProjectionValue(props.useProjection);
      const view = normalizeView(rawView);
      const [open, setOpen] = React.useState(false);
      const [pending, setPending] = React.useState(false);
      const [error, setError] = React.useState('');
      const anchorRef = React.useRef(null);
      const popRef = React.useRef(null);
      const pendingRef = React.useRef(false);
      const canRun = typeof props.runGateCommand === 'function';
      const sessionId = props.sessionId;

      React.useEffect(function listenOutside() {
        if (!open) return undefined;
        if (typeof document === 'undefined') return undefined;
        const onMouseDown = function onMouseDown(event) {
          try {
            const target = event ? event.target : undefined;
            const anchor = anchorRef.current;
            const pop = popRef.current;
            if (anchor && typeof anchor.contains === 'function' && anchor.contains(target)) return;
            if (pop && typeof pop.contains === 'function' && pop.contains(target)) return;
            setOpen(false);
          } catch (_error) {
            setOpen(false);
          }
        };
        const onKeyDown = function onKeyDown(event) {
          if (event && event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('mousedown', onMouseDown);
        document.addEventListener('keydown', onKeyDown);
        return function cleanup() {
          document.removeEventListener('mousedown', onMouseDown);
          document.removeEventListener('keydown', onKeyDown);
        };
      }, [open]);

      const execute = function execute(command) {
        if (pendingRef.current || !canRun) return;
        pendingRef.current = true;
        setPending(true);
        setError('');
        let result;
        try {
          result = props.runGateCommand(sessionId, command);
        } catch (reason) {
          pendingRef.current = false;
          setPending(false);
          setError(tr('failed', { message: reason && reason.message ? reason.message : String(reason) }));
          return;
        }
        Promise.resolve(result).then(function onResult(resolved) {
          const failure = errorText(resolved);
          if (failure !== '') setError(tr('failed', { message: failure }));
        }, function onFailure(reason) {
          setError(tr('failed', { message: reason && reason.message ? reason.message : String(reason) }));
        }).then(function settle() {
          pendingRef.current = false;
          setPending(false);
        });
      };

      const active = view.active === true;
      const statusKind = workflowStatusKind(view);
      const label = tr('label');
      let summary;
      if (statusKind === 'on') summary = tr('onStatus', { phase: phaseText(view, tr) });
      else if (statusKind === 'cancelled') summary = tr('cancelledStatus');
      else summary = tr('offStatus');
      const statusClass = statusKind === 'on' ? 'ewfg-status is-on' : statusKind === 'cancelled' ? 'ewfg-status is-cancelled' : 'ewfg-status';
      const lockedTrim = active;

      const popChildren = [];
      popChildren.push(h('div', { key: 'title', className: 'ewfg-pop-title' }, tr('settingsTitle')));
      popChildren.push(h('div', { key: 'enable', className: 'ewfg-pop-section' },
        h('div', { className: 'ewfg-setting-row' },
          h('span', { className: 'ewfg-setting-label' }, tr('enableLabel')),
          renderSwitch({
            label: tr('enableLabel'),
            checked: active,
            disabled: pending || !canRun,
            className: 'ewfg-switch ewfg-enable-switch',
            onClick: function toggleWorkflow() { execute(active ? 'off' : 'on'); },
          })
        ),
        h('div', { className: 'ewfg-pop-hint' }, tr('hint'))
      ));
      const trimChildren = [
        h('div', { key: 'trim-title', className: 'ewfg-setting-row' },
          h('span', { className: 'ewfg-setting-label' }, tr('trimTitle'))
        ),
      ];
      if (lockedTrim) {
        trimChildren.push(h('div', { key: 'trim-locked', className: 'ewfg-pop-hint ewfg-locked-hint' }, tr('trimLocked')));
      }
      for (let index = 0; index < TRIM_KEYS.length; index += 1) {
        const key = TRIM_KEYS[index];
        const checked = view.trim[key] !== false;
        trimChildren.push(h('div', { key: 'trim-row-' + key, className: 'ewfg-setting-row' },
          h('span', { className: 'ewfg-setting-label' }, tr(TRIM_LABEL_KEY[key])),
          renderSwitch({
            label: tr(TRIM_LABEL_KEY[key]),
            checked: checked,
            disabled: lockedTrim || pending || !canRun,
            className: 'ewfg-switch ewfg-trim-switch',
            extraProps: { 'data-trim-key': key },
            onClick: (function makeTrimHandler(trimKey, currentValue) {
              return function toggleTrim() {
                execute('trim ' + trimKey + '=' + (currentValue ? 'off' : 'on'));
              };
            })(key, checked),
          })
        ));
      }
      trimChildren.push(h('div', { key: 'trim-hint', className: 'ewfg-pop-hint' }, tr('trimHint')));
      popChildren.push(h('div', { key: 'trim', className: 'ewfg-pop-section' }, trimChildren));
      popChildren.push(h('div', { key: 'cancel', className: 'ewfg-pop-section' },
        h('button', {
          type: 'button',
          className: 'ewfg-cancel-btn',
          disabled: !active || pending || !canRun,
          title: tr('cancelHint'),
          onClick: function cancelWorkflow() { execute('cancel'); },
        }, tr('cancelWorkflow'))
      ));
      if (error !== '') {
        popChildren.push(h('div', { key: 'error', className: 'ewfg-pop-error', role: 'alert' }, error));
      }

      const trigger = h('button', {
        key: 'trigger',
        type: 'button',
        className: 'ewfg-trigger',
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        title: tr('dockHint'),
        onClick: function toggleOpen() { setOpen(function flip(value) { return !value; }); },
      },
        h('span', { className: 'ewfg-label' }, label),
        h('span', { className: statusClass }, summary),
        h('span', { className: 'ewfg-caret', 'aria-hidden': 'true' }, open ? '▾' : '▴')
      );

      const anchorChildren = [trigger];
      if (open) {
        anchorChildren.push(h('div', {
          key: 'popover',
          className: 'ewfg-popover',
          role: 'dialog',
          'aria-label': tr('settingsTitle'),
          ref: popRef,
        }, popChildren));
      }

      return h(React.Fragment, null,
        h('style', { key: 'style' }, CSS),
        h('div', { key: 'row', className: 'ewfg-row' },
          h('div', { className: 'ewfg-anchor', ref: anchorRef }, anchorChildren)
        )
      );
    }

    function GateSettingsSection(props) {
      const tr = typeof props.t === 'function' ? props.t : fallbackT;
      const configForm = props.configForm;
      const initialSnapshot = readConfigFormSnapshot(configForm);
      const [formState, setFormState] = React.useState(function initFormState() { return initialSnapshot; });
      const [fields, setFields] = React.useState(function initFields() { return settingsDraftFromValue(initialSnapshot && initialSnapshot.value); });
      const [saving, setSaving] = React.useState(false);
      const [saveError, setSaveError] = React.useState('');
      const [fieldError, setFieldError] = React.useState('');
      const mountedRef = React.useRef(true);
      const dirtyRef = React.useRef(false);
      const savingRef = React.useRef(false);

      React.useEffect(function manageFormSubscription() {
        mountedRef.current = true;
        if (!configForm || typeof configForm.subscribe !== 'function') {
          return function cleanupMounted() { mountedRef.current = false; };
        }
        const listener = function onFormSnapshot(next) {
          if (!mountedRef.current) return;
          const snapshot = resolveSubscribedSnapshot(next, configForm);
          if (!snapshot) return;
          setFormState(snapshot);
          if (!dirtyRef.current) setFields(settingsDraftFromValue(snapshot.value));
        };
        let unsubscribe;
        try {
          unsubscribe = configForm.subscribe(listener);
        } catch (_error) {
          unsubscribe = undefined;
        }
        return function cleanupSubscription() {
          mountedRef.current = false;
          if (typeof unsubscribe === 'function') {
            try { unsubscribe(); } catch (_error) { /* 取消订阅失败不影响卸载 */ }
          }
        };
      }, [configForm]);

      const snapshot = formState || readConfigFormSnapshot(configForm);
      const status = snapshot ? (typeof snapshot.status === 'string' ? snapshot.status : 'ready') : 'unavailable';
      const writable = snapshot ? snapshot.writable !== false : false;
      const controlsDisabled = saving || !writable;

      const updateField = function updateField(name, value) {
        dirtyRef.current = true;
        setFields(function merge(previous) {
          const next = {
            timeoutEnabled: previous.timeoutEnabled,
            timeoutSeconds: previous.timeoutSeconds,
            timeoutBehavior: previous.timeoutBehavior,
          };
          next[name] = value;
          return next;
        });
      };

      const finishSaving = function finishSaving() {
        savingRef.current = false;
        if (mountedRef.current) setSaving(false);
      };

      const failSave = function failSave(reason) {
        savingRef.current = false;
        if (!mountedRef.current) return;
        setSaving(false);
        setSaveError(tr('saveFailed', { message: remoteErrorMessage(reason) }));
      };

      const saveSettings = function saveSettings() {
        if (savingRef.current || status !== 'ready' || !writable) return;
        if (!configForm || typeof configForm.mutate !== 'function') {
          setSaveError(tr('settingsUnavailable'));
          return;
        }
        const seconds = parseTimeoutSecondsInput(fields.timeoutSeconds);
        if (seconds === null) {
          setFieldError(tr('timeoutSecondsError'));
          return;
        }
        setFieldError('');
        setSaveError('');
        const enabled = fields.timeoutEnabled === true;
        const behavior = fields.timeoutBehavior === 'pending' ? 'pending' : 'recommend';
        const revision = snapshot ? snapshot.revision : undefined;
        savingRef.current = true;
        setSaving(true);
        const ops = [
          { op: 'set', path: ['timeoutEnabled'], value: enabled },
          { op: 'set', path: ['timeoutSeconds'], value: seconds },
          { op: 'set', path: ['timeoutBehavior'], value: behavior },
        ];
        let mutated;
        try {
          mutated = configForm.mutate(ops, revision);
        } catch (reason) {
          failSave(reason);
          return;
        }
        Promise.resolve(mutated).then(function onMutated(ok) {
          if (!mountedRef.current) return;
          if (ok === false) {
            failSave(tr('saveRejected'));
            return;
          }
          dirtyRef.current = false;
          setFields({ timeoutEnabled: enabled, timeoutSeconds: String(seconds), timeoutBehavior: behavior });
          const refreshed = readConfigFormSnapshot(configForm);
          if (refreshed) setFormState(refreshed);
          setSaveError('');
          finishSaving();
        }, function onMutateFailure(reason) {
          failSave(reason);
        });
      };

      const rootChildren = [];
      rootChildren.push(h('div', { key: 'title', className: 'ewfg-settings-title' }, tr('settingsTitle')));
      rootChildren.push(h('div', { key: 'card-support', className: 'ewfg-settings-warn', role: 'note' }, tr('cardSupportHint')));
      if (!snapshot || status === 'unavailable') {
        rootChildren.push(h('div', { key: 'unavailable', className: 'ewfg-settings-hint ewfg-settings-unavailable', role: 'status' }, tr('settingsUnavailable')));
      } else if (status === 'loading') {
        rootChildren.push(h('div', { key: 'loading', className: 'ewfg-settings-hint ewfg-settings-loading', role: 'status' }, tr('loading')));
      } else {
        rootChildren.push(h('p', { key: 'hint', className: 'ewfg-settings-hint' }, tr('timeoutHint')));
        if (!writable) {
          rootChildren.push(h('div', { key: 'readonly', className: 'ewfg-settings-hint ewfg-settings-readonly', role: 'status' }, tr('settingsReadOnly')));
        }
        rootChildren.push(h('div', { key: 'timeout-enabled', className: 'ewfg-settings-row' },
          h('span', { className: 'ewfg-settings-label' }, tr('timeoutEnabledLabel')),
          renderSwitch({
            label: tr('timeoutEnabledLabel'),
            checked: fields.timeoutEnabled === true,
            disabled: controlsDisabled,
            className: 'ewfg-switch ewfg-settings-switch',
            extraProps: { 'data-setting': 'timeoutEnabled' },
            onClick: function toggleTimeout() { updateField('timeoutEnabled', fields.timeoutEnabled !== true); },
          })
        ));
        rootChildren.push(h('div', { key: 'timeout-seconds', className: 'ewfg-settings-row' },
          h('label', { className: 'ewfg-settings-label', htmlFor: 'ewfg-timeout-seconds' }, tr('timeoutSecondsLabel')),
          h('input', {
            id: 'ewfg-timeout-seconds',
            type: 'number',
            min: TIMEOUT_SECONDS_MIN,
            max: TIMEOUT_SECONDS_MAX,
            step: 1,
            className: 'ewfg-settings-input ewfg-settings-seconds',
            value: fields.timeoutSeconds,
            disabled: controlsDisabled,
            'aria-label': tr('timeoutSecondsLabel'),
            'data-setting': 'timeoutSeconds',
            onChange: function onSecondsChange(event) {
              const value = event && event.target ? event.target.value : '';
              updateField('timeoutSeconds', typeof value === 'string' ? value : String(value));
            },
          })
        ));
        rootChildren.push(h('div', { key: 'timeout-behavior', className: 'ewfg-settings-row' },
          h('label', { className: 'ewfg-settings-label', htmlFor: 'ewfg-timeout-behavior' }, tr('timeoutBehaviorLabel')),
          h('select', {
            id: 'ewfg-timeout-behavior',
            className: 'ewfg-settings-select',
            value: fields.timeoutBehavior,
            disabled: controlsDisabled,
            'aria-label': tr('timeoutBehaviorLabel'),
            'data-setting': 'timeoutBehavior',
            onChange: function onBehaviorChange(event) {
              const value = event && event.target ? event.target.value : '';
              updateField('timeoutBehavior', value === 'pending' ? 'pending' : 'recommend');
            },
          },
            h('option', { key: 'pending', value: 'pending' }, tr('timeoutBehaviorPending')),
            h('option', { key: 'recommend', value: 'recommend' }, tr('timeoutBehaviorRecommend'))
          )
        ));
        if (fieldError !== '') {
          rootChildren.push(h('div', { key: 'field-error', className: 'ewfg-settings-error ewfg-settings-field-error', role: 'alert' }, fieldError));
        }
        if (saveError !== '') {
          rootChildren.push(h('div', { key: 'save-error', className: 'ewfg-settings-error ewfg-settings-save-error', role: 'alert' }, saveError));
        }
        rootChildren.push(h('div', { key: 'actions', className: 'ewfg-settings-actions' },
          h('button', {
            type: 'button',
            className: 'ewfg-settings-btn ewfg-settings-save',
            disabled: saving || !writable,
            onClick: saveSettings,
          }, saving ? tr('saving') : tr('save'))
        ));
      }

      return h(React.Fragment, null,
        h('style', { key: 'style' }, CSS),
        h('div', {
          key: 'settings',
          className: 'ewfg-settings',
          'data-config-status': status,
          'data-writable': writable ? 'true' : 'false',
        }, rootChildren)
      );
    }

    function HiddenGateCommandRow(props) {
      if (props && props.node && props.node.outcome && props.node.outcome.kind === 'error') {
        const text = props.node.outcome.text || (props.t && typeof props.t === 'function' ? props.t('commandFailed') : 'Command failed');
        return h(React.Fragment, null,
          h('style', { key: 'style' }, COMMAND_VIEW_CSS),
          h('span', { key: 'error', className: 'ewfg-command-error' }, text)
        );
      }
      return h(React.Fragment, null,
        h('style', { key: 'style' }, COMMAND_VIEW_CSS),
        h('span', { key: 'marker', className: 'ewfg-command-hidden', 'aria-hidden': 'true' })
      );
    }

    function ViewPage(props) {
      const tr = typeof props.t === 'function' ? props.t : fallbackT;
      const rawView = safeProjectionValue(props.useProjection);
      const view = normalizeView(rawView);
      const cwdValue = safeCwd(props.useSession);
      const sessionId = props.sessionId;
      const workspaceFiles = props.workspaceFiles;
      const openResource = props.openResource;
      const hasFilesApi = !!(workspaceFiles && typeof workspaceFiles.list === 'function' && typeof workspaceFiles.read === 'function');

      const [manualStage, setManualStage] = React.useState(null);
      const [selectedFile, setSelectedFile] = React.useState(null);
      const [artifacts, setArtifacts] = React.useState([]);
      const [loadingList, setLoadingList] = React.useState(hasFilesApi && !!cwdValue);
      const [listError, setListError] = React.useState('');
      const [content, setContent] = React.useState(EMPTY_CONTENT);
      const [openError, setOpenError] = React.useState('');
      const [refreshNonce, setRefreshNonce] = React.useState(0);
      const filesApiRef = React.useRef(null);
      const listRequestRef = React.useRef({ seq: 0, controller: null });
      const contentRequestRef = React.useRef({ seq: 0, controller: null });
      filesApiRef.current = workspaceFiles || null;

      const stageSetKey = view.stages.map(function stageId(stage) { return stage.id; }).join(',');
      const stagesKey = view.stages.map(function stageState(stage) { return stage.id + ':' + stage.status; }).join('|');
      const trimKey = (view.trim.design ? '1' : '0') + (view.trim.coding ? '1' : '0') + (view.trim.review ? '1' : '0');
      const viewKey = (view.active ? '1' : '0') + '|' + view.phase + '|' + view.workflowSeq + '|' + trimKey + '|' + view.topic + '|' + stagesKey;
      const defaultStage = currentStageId(view.stages) || (view.stages.length > 0 ? view.stages[0].id : 'requirements');
      let effectiveStage = defaultStage;
      if (manualStage && manualStage.sessionId === sessionId && manualStage.stageSetKey === stageSetKey && view.stages.some(function includes(stage) { return stage.id === manualStage.stage; })) {
        effectiveStage = manualStage.stage;
      }
      const activeSelected = selectedFile && selectedFile.sessionId === sessionId ? selectedFile : null;
      const activePath = activeSelected ? activeSelected.path : null;
      const selectedArtifact = activeSelected ? (artifacts.find(function byPath(item) { return item.path === activeSelected.path; }) || activeSelected) : null;
      const currentContent = content && content.path === activePath ? content : { loading: false, text: '', error: '', truncated: false, path: activePath };

      React.useEffect(function loadArtifactsEffect() {
        const holder = listRequestRef.current;
        if (holder.controller) {
          try { holder.controller.abort(); } catch (_error) { /* ignore */ }
        }
        holder.seq += 1;
        const seq = holder.seq;
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        holder.controller = controller;
        const signal = controller ? controller.signal : undefined;
        if (!hasFilesApi || !cwdValue) {
          setArtifacts([]);
          setLoadingList(false);
          setListError('');
          return function cleanupEmpty() {
            if (controller) { try { controller.abort(); } catch (_error) { /* ignore */ } }
          };
        }
        setLoadingList(true);
        setListError('');
        const api = filesApiRef.current;
        Promise.resolve().then(function startLoad() {
          return loadArtifactIndex(api, sessionId, cwdValue, signal);
        }).then(function onLoaded(list) {
          if (holder.seq !== seq) return;
          if (signal && signal.aborted) return;
          setArtifacts(list);
          setLoadingList(false);
        }, function onLoadError(reason) {
          if (holder.seq !== seq) return;
          if (signal && signal.aborted) return;
          if (reason && (reason.name === 'AbortError' || reason.code === 'ABORT_ERR')) return;
          setArtifacts([]);
          setListError(remoteErrorMessage(reason));
          setLoadingList(false);
        });
        return function cleanupLoad() {
          if (controller) { try { controller.abort(); } catch (_error) { /* ignore */ } }
        };
      }, [sessionId, cwdValue, viewKey, effectiveStage, refreshNonce, hasFilesApi]);

      React.useEffect(function loadContentEffect() {
        const holder = contentRequestRef.current;
        if (holder.controller) {
          try { holder.controller.abort(); } catch (_error) { /* ignore */ }
        }
        holder.seq += 1;
        const seq = holder.seq;
        if (!activePath) {
          holder.controller = null;
          setContent(EMPTY_CONTENT);
          return undefined;
        }
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        holder.controller = controller;
        const signal = controller ? controller.signal : undefined;
        const cleanupContent = function cleanupContent() {
          if (controller) { try { controller.abort(); } catch (_error) { /* ignore */ } }
        };
        if (!hasFilesApi) {
          setContent({ loading: false, text: '', error: tr('filesUnavailable'), truncated: false, path: activePath });
          return cleanupContent;
        }
        setContent({ loading: true, text: '', error: '', truncated: false, path: activePath });
        const api = filesApiRef.current;
        Promise.resolve().then(function startRead() {
          return readAllContent(api, sessionId, activePath, signal);
        }).then(function onContent(result) {
          if (holder.seq !== seq) return;
          if (signal && signal.aborted) return;
          setContent({ loading: false, text: result.text, error: '', truncated: result.truncated, path: activePath });
        }, function onContentError(reason) {
          if (holder.seq !== seq) return;
          if (signal && signal.aborted) return;
          if (reason && (reason.name === 'AbortError' || reason.code === 'ABORT_ERR')) return;
          setContent({ loading: false, text: '', error: remoteErrorMessage(reason), truncated: false, path: activePath });
        });
        return cleanupContent;
      }, [sessionId, activePath, hasFilesApi, refreshNonce]);

      const chooseStage = function chooseStage(stageId) {
        setManualStage({ stage: stageId, sessionId: sessionId, stageSetKey: stageSetKey });
        setSelectedFile(null);
        setOpenError('');
        setContent(EMPTY_CONTENT);
      };

      const selectArtifact = function selectArtifact(artifact) {
        setSelectedFile(Object.assign({}, artifact, { sessionId: sessionId }));
        setOpenError('');
        setContent({ loading: true, text: '', error: '', truncated: false, path: artifact.path });
      };

      const backToList = function backToList() {
        setSelectedFile(null);
        setOpenError('');
        setContent(EMPTY_CONTENT);
      };

      const refreshAll = function refreshAll() {
        setRefreshNonce(function bump(value) { return value + 1; });
      };

      const openPreview = function openPreview(artifact) {
        if (typeof openResource !== 'function') return;
        setOpenError('');
        try {
          const address = sessionFileAddress(sessionId, artifact.path);
          const pendingOpen = openResource(address, {});
          if (pendingOpen && typeof pendingOpen.then === 'function') {
            pendingOpen.then(undefined, function onOpenError(reason) {
              setOpenError(reason && reason.message ? reason.message : String(reason));
            });
          }
        } catch (reason) {
          setOpenError(reason && reason.message ? reason.message : String(reason));
        }
      };

      const renderBadges = function renderBadges(artifact) {
        const badges = [];
        if (artifact.status) {
          badges.push(h('span', {
            key: 'status',
            className: artifact.status === '定稿' ? 'ewfg-badge ewfg-badge-status is-final' : 'ewfg-badge ewfg-badge-status',
          }, statusBadgeText(artifact.status, tr)));
        }
        if (artifact.version) {
          badges.push(h('span', { key: 'version', className: 'ewfg-badge ewfg-badge-version' }, artifact.version));
        }
        if (badges.length === 0) return null;
        return h('span', { className: 'ewfg-badges' }, badges);
      };

      const statusText = workflowStatusText(view, tr);
      const phaseDisplay = phaseText(view, tr);
      const visibleArtifacts = filterArtifacts(artifacts, effectiveStage, view.trim);
      const groups = groupArtifacts(visibleArtifacts, view.topic);

      const statusColumn = h('aside', { key: 'status', className: 'ewfg-statuscol', 'aria-label': tr('statusLabel') },
        h('div', { className: 'ewfg-statusbar' },
          h('div', { className: 'ewfg-status-row' },
            h('span', { className: 'ewfg-status-key' }, tr('statusLabel')),
            h('span', { className: 'ewfg-status-val' }, statusText)
          ),
          h('div', { className: 'ewfg-status-row' },
            h('span', { className: 'ewfg-status-key' }, tr('currentPhaseLabel')),
            h('span', { className: 'ewfg-status-val' }, phaseDisplay)
          ),
          h('div', { className: 'ewfg-status-row' },
            h('span', { className: 'ewfg-status-key' }, tr('currentTopicLabel')),
            h('span', { className: 'ewfg-status-val' }, view.topic || tr('topicPlaceholder'))
          )
        ),
        h('div', { className: 'ewfg-flow' },
          h('div', { className: 'ewfg-flow-title' }, tr('stageFlowTitle')),
          h('div', { className: 'ewfg-stage-list' },
            view.stages.map(function renderStage(stage) {
              const selected = stage.id === effectiveStage;
              const classes = ['ewfg-stage', 'is-' + stage.status];
              if (selected) classes.push('is-selected');
              return h('button', {
                key: 'stage-' + stage.id,
                type: 'button',
                className: classes.join(' '),
                'aria-pressed': selected,
                'data-stage-id': stage.id,
                'data-stage-status': stage.status,
                title: stageLabel(stage.id, tr) + ' · ' + stageStatusLabel(stage.status, tr),
                onClick: (function makeStageHandler(stageId) {
                  return function onStageClick() { chooseStage(stageId); };
                })(stage.id),
              },
                h('span', { className: 'ewfg-stage-dot', 'aria-hidden': 'true' }),
                h('span', { className: 'ewfg-stage-name' }, stageLabel(stage.id, tr))
              );
            })
          )
        )
      );

      let listBody;
      if (!cwdValue) {
        listBody = h('div', { key: 'no-workspace', className: 'ewfg-empty' }, tr('noWorkspace'));
      } else if (loadingList) {
        listBody = h('div', { key: 'loading', className: 'ewfg-empty ewfg-loading' }, tr('loading'));
      } else if (listError !== '') {
        listBody = h('div', { key: 'list-error', className: 'ewfg-empty ewfg-error', role: 'alert' }, tr('listFailed', { message: listError }));
      } else if (groups.length === 0) {
        listBody = h('div', { key: 'no-artifacts', className: 'ewfg-empty' }, tr('noArtifacts'));
      } else {
        listBody = groups.map(function renderGroup(group) {
          const headChildren = [
            h('span', { key: 'name', className: 'ewfg-topic-name' }, group.topic),
          ];
          if (group.current) {
            headChildren.push(h('span', { key: 'current', className: 'ewfg-topic-current' }, tr('currentTopicBadge')));
          }
          return h('div', { key: 'group-' + group.topic, className: 'ewfg-topic-group' },
            h('div', { className: 'ewfg-topic-head' }, headChildren),
            group.items.map(function renderFile(artifact) {
              const isSelected = !!(activeSelected && activeSelected.path === artifact.path);
              return h('button', {
                key: 'file-' + artifact.path,
                type: 'button',
                className: isSelected ? 'ewfg-file is-selected' : 'ewfg-file',
                'aria-pressed': isSelected,
                'data-path': artifact.path,
                onClick: (function makeFileHandler(item) {
                  return function onFileClick() { selectArtifact(item); };
                })(artifact),
              },
                h('span', { className: 'ewfg-file-name' }, artifact.name),
                renderBadges(artifact)
              );
            })
          );
        });
      }

      const listColumn = h('section', { key: 'list', className: 'ewfg-listcol' },
        h('div', { className: 'ewfg-col-head' },
          h('span', { className: 'ewfg-col-title' }, tr('artifactsTitle') + ' · ' + stageLabel(effectiveStage, tr)),
          h('button', {
            type: 'button',
            className: 'ewfg-refresh',
            disabled: loadingList || !hasFilesApi || !cwdValue,
            onClick: refreshAll,
          }, tr('refresh'))
        ),
        h('div', { className: 'ewfg-list-body' }, listBody)
      );

      let contentColumn;
      if (!selectedArtifact) {
        contentColumn = h('section', { key: 'content', className: 'ewfg-contentcol' },
          h('div', { className: 'ewfg-empty' }, tr('selectFile'))
        );
      } else {
        let bodyNode;
        if (currentContent.loading) {
          bodyNode = h('div', { className: 'ewfg-empty ewfg-loading' }, tr('loading'));
        } else if (currentContent.error !== '') {
          bodyNode = h('div', { className: 'ewfg-empty ewfg-error', role: 'alert' }, tr('readFailed', { message: currentContent.error }));
        } else {
          const markdownNodes = renderMarkdown(currentContent.text);
          const contentChildren = [];
          if (currentContent.truncated) {
            contentChildren.push(h('div', { key: 'truncated', className: 'ewfg-notice', role: 'status' }, tr('truncated')));
          }
          if (currentContent.text === '') {
            contentChildren.push(h('div', { key: 'empty', className: 'ewfg-empty' }, tr('emptyFile')));
          } else {
            for (let index = 0; index < markdownNodes.length; index += 1) contentChildren.push(markdownNodes[index]);
          }
          bodyNode = contentChildren;
        }
        const headChildren = [];
        headChildren.push(h('div', { key: 'title-row', className: 'ewfg-content-title-row' },
          h('div', { className: 'ewfg-content-title-wrap' },
            h('div', { className: 'ewfg-content-name' }, selectedArtifact.name),
            h('div', { className: 'ewfg-content-meta' },
              h('span', { className: 'ewfg-content-topic' }, selectedArtifact.topic),
              h('span', { className: 'ewfg-content-stage' }, stageLabel(selectedArtifact.stage, tr)),
              renderBadges(selectedArtifact)
            )
          ),
          h('div', { className: 'ewfg-content-actions' },
            h('button', { type: 'button', className: 'ewfg-btn ewfg-back', onClick: backToList }, tr('backToList')),
            typeof openResource === 'function'
              ? h('button', {
                type: 'button',
                className: 'ewfg-btn ewfg-open-preview',
                onClick: function onOpenPreview() { openPreview(selectedArtifact); },
              }, tr('openPreview'))
              : null
          )
        ));
        if (openError !== '') {
          headChildren.push(h('div', { key: 'open-error', className: 'ewfg-inline-error', role: 'alert' }, tr('openFailed', { message: openError })));
        }
        contentColumn = h('section', { key: 'content', className: 'ewfg-contentcol' },
          h('div', { className: 'ewfg-content-head' }, headChildren),
          h('div', { className: 'ewfg-content-body ewfg-md' }, bodyNode)
        );
      }

      return h(React.Fragment, null,
        h('style', { key: 'style' }, CSS),
        h('div', {
          key: 'view',
          className: 'ewfg-view',
          'data-has-file': activeSelected ? 'true' : 'false',
        },
          h('div', { className: 'ewfg-cols', 'data-has-file': activeSelected ? 'true' : 'false' }, statusColumn, listColumn, contentColumn)
        )
      );
    }

    function apply(ctx) {
      ctx.effect(function registerLocale() { return ctx.locale.register(NS, { zh: zh, en: en }); }, NS + ': locale');
      const boundT = ctx.locale && typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : fallbackT;

      try {
        ctx.slots.inject(COMMAND_VIEW_SLOT, function registerCommandView() {
          return ctx.slots.register({
            name: COMMAND_VIEW_SLOT,
            key: 'workflow-gate',
            locale: NS,
          }, HiddenGateCommandRow);
        });
      } catch (_error) { /* 命令视图不可用时不影响其他界面 */ }

      try {
        ctx.inject(['remote', 'remote:commands'], function injectCommands(child) {
          const runGateCommand = function runGateCommand(sessionId, rawInput) {
            const execute = child.remote && child.remote.commands ? child.remote.commands.execute : undefined;
            if (typeof execute !== 'function') {
              return Promise.resolve({ ok: false, error: { message: 'remote commands are unavailable' } });
            }
            try {
              return execute(sessionId, '/workflow-gate ' + rawInput, []);
            } catch (reason) {
              return Promise.resolve({ ok: false, error: { message: reason && reason.message ? reason.message : String(reason) } });
            }
          };
          try {
            child.slots.inject(INPUT_DOCK_SLOT, function registerInputDock() {
              return child.slots.register({
                name: INPUT_DOCK_SLOT,
                id: 'engineering-workflow-gate',
                order: 90,
                locale: NS,
                inject: function injectedProps() { return { runGateCommand: runGateCommand }; },
              }, GateDock);
            });
          } catch (_error) { /* 输入区设置暂不可用 */ }
        });
      } catch (_error) { /* 命令服务不可用时其他界面仍可工作 */ }

      try {
        ctx.inject(['remote', 'remote:workspaceFiles', 'sidebarRight'], function injectView(child) {
          const workspaceFiles = (child.remote && child.remote.workspaceFiles) || child['remote:workspaceFiles'];
          const sidebarRight = child.sidebarRight;
          const openResource = sidebarRight && typeof sidebarRight.openResource === 'function'
            ? function openResourceInSidebar(address, options) { return sidebarRight.openResource(address, options); }
            : undefined;
          try {
            child.slots.inject(VIEW_SLOT, function registerView() {
              return child.slots.register({
                name: VIEW_SLOT,
                id: 'engineering-workflow',
                order: 40,
                locale: NS,
                label: function viewLabel() { return boundT('viewTab'); },
                inject: function injectedViewProps() {
                  return { workspaceFiles: workspaceFiles, openResource: openResource };
                },
              }, ViewPage);
            });
          } catch (_error) { /* 工程化页面暂不可用 */ }
        });
      } catch (_error) { /* 文件或侧边栏服务不可用时不注册页面 */ }

      try {
        ctx.inject(['configForms'], function injectSettings(child) {
          const configForms = child.configForms;
          if (!configForms || typeof configForms.get !== 'function') return;
          let configForm;
          try { configForm = configForms.get(CONFIG_NAMESPACE); } catch (_error) { configForm = undefined; }
          try {
            child.slots.inject(SETTINGS_SLOT, function registerSettingsSection() {
              return child.slots.register({
                name: SETTINGS_SLOT,
                id: 'engineering-workflow',
                order: 30,
                locale: NS,
                label: function settingsSectionLabel() { return boundT('settingsTitle'); },
                inject: function injectedSettingsProps() {
                  return { configForm: configForm };
                },
              }, GateSettingsSection);
            });
          } catch (_error) { /* 设置分区暂不可用 */ }
        });
      } catch (_error) { /* 配置或设置服务不可用时不注册设置分区 */ }
    }

    const internals = {
      STAGE_IDS: STAGE_IDS,
      TRIM_KEYS: TRIM_KEYS,
      MAX_CONTENT_PAGES: MAX_CONTENT_PAGES,
      MAX_CONTENT_LINES: MAX_CONTENT_LINES,
      CONTENT_PAGE_LINES: CONTENT_PAGE_LINES,
      META_LINES: META_LINES,
      zh: zh,
      en: en,
      fallbackT: fallbackT,
      errorText: errorText,
      remoteErrorMessage: remoteErrorMessage,
      isNotFoundError: isNotFoundError,
      DEFAULT_TIMEOUT_SETTINGS: DEFAULT_TIMEOUT_SETTINGS,
      TIMEOUT_SECONDS_MIN: TIMEOUT_SECONDS_MIN,
      TIMEOUT_SECONDS_MAX: TIMEOUT_SECONDS_MAX,
      parseTimeoutSecondsInput: parseTimeoutSecondsInput,
      normalizeSavedSettings: normalizeSavedSettings,
      settingsDraftFromValue: settingsDraftFromValue,
      normalizeView: normalizeView,
      normalizeTrim: normalizeTrim,
      stageEnabled: stageEnabled,
      isStageEnabled: stageEnabled,
      fallbackStages: fallbackStages,
      workflowStatusKind: workflowStatusKind,
      workflowStatusText: workflowStatusText,
      phaseText: phaseText,
      stageLabel: stageLabel,
      statusBadgeText: statusBadgeText,
      currentStageId: currentStageId,
      classifyArtifact: classifyArtifact,
      parseMetadata: parseMetadata,
      filterArtifacts: filterArtifacts,
      groupArtifacts: groupArtifacts,
      compareArtifacts: compareArtifacts,
      joinHostPath: joinHostPath,
      encodeAddressSegment: encodeAddressSegment,
      encodeAddressPath: encodeAddressPath,
      sessionFileAddress: sessionFileAddress,
      parseMarkdown: parseMarkdown,
      renderMarkdown: renderMarkdown,
      parseInlineTokens: parseInlineTokens,
      loadArtifactIndex: loadArtifactIndex,
      readAllContent: readAllContent,
    };

    return {
      inject: ['slots', 'locale'],
      apply: apply,
      __internals: internals,
    };
  },
});
