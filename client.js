// dsh-engineering-workflow-gate 浏览器半：会话输入区下方的工程化工作流门禁开关。
// 只通过宿主命令 /workflow-gate on|off 切换状态，并从会话投影 wire 视图读取开关状态。
window.__ModuleLoader__.load({
  id: 'dsh-engineering-workflow-gate',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'engineering-workflow-gate';
    const SLOT = 'conversation.composer.dock';
    const HERO_OPTIONS_SLOT = 'conversation.hero.options';
    const COMMAND_VIEW_SLOT = 'conversation.chat.commandview';
    const PROJECTION = 'engineeringWorkflowGate';

    const zh = {
      label: '工程化工作流',
      hint: '打开后强制加载 engineering-workflow 技能并进入门禁流程；关闭只放开门禁，不剪裁已加载的技能内容。',
      onStatus: '已开启 · {phase}',
      offStatus: '已关闭',
      failed: '切换失败：{message}',
      unavailable: '宿主命令暂不可用',
      commandFailed: '命令失败',
    };
    const en = {
      label: 'Engineering workflow',
      hint: 'On forces the engineering-workflow skill and enters the gate flow; off only releases the gate and keeps loaded skill content.',
      onStatus: 'On · {phase}',
      offStatus: 'Off',
      failed: 'Switch failed: {message}',
      unavailable: 'Host command unavailable',
      commandFailed: 'Command failed',
    };

    const COMMAND_VIEW_CSS = '[data-chat-flow-kind="command"]:has(.ewfg-command-hidden){display:none!important;}'
      + '.ewfg-command-error{font-size:12px;line-height:18px;color:var(--dsw-alias-state-danger-primary,#c0392b);white-space:pre-wrap;}';
    const CSS = [
      '.ewfg-row{display:flex;align-items:center;gap:8px;padding:2px 4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,inherit);}',
      '.ewfg-label{color:var(--dsw-alias-label-secondary,inherit);}',
      '.ewfg-status{color:var(--dsw-alias-label-tertiary,inherit);}',
      '.ewfg-status.is-on{color:var(--dsw-alias-brand-primary,inherit);}',
      '.ewfg-switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l3,#c9ccd1);cursor:pointer;}',
      '.ewfg-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,#247bbf);}',
      '.ewfg-switch:disabled{cursor:default;opacity:.5;}',
      '.ewfg-switch:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#247bbf));outline-offset:2px;}',
      '.ewfg-thumb{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground,#fff);transition:transform 120ms ease;}',
      '.ewfg-switch[aria-checked="false"] .ewfg-thumb{background:var(--dsw-alias-switch-thumb,#fff);}',
      '.ewfg-switch[aria-checked="true"] .ewfg-thumb{transform:translateX(16px);}',
      '.ewfg-error{color:var(--dsw-alias-state-danger-primary,#c0392b);}',
    ].join('');

    function errorText(result) {
      if (!result) return '';
      if (result.ok === false) return result.error?.message ?? JSON.stringify(result.error ?? '');
      const outcome = result.value?.result ?? result.value;
      if (outcome?.kind === 'error') return outcome.text ?? '';
      return '';
    }

    function GateSwitch(props) {
      const { sessionId, useProjection, t, runGateCommand } = props;
      const view = typeof useProjection === 'function' ? useProjection(PROJECTION) : undefined;
      const [pending, setPending] = React.useState(false);
      const [error, setError] = React.useState('');
      const active = view?.active === true;
      const canRun = typeof runGateCommand === 'function';
      const toggle = () => {
        if (pending || !canRun) return;
        setPending(true);
        setError('');
        Promise.resolve(runGateCommand(sessionId, active ? 'off' : 'on'))
          .then(result => {
            const failure = errorText(result);
            if (failure !== '') setError(t('failed', { message: failure }));
          }, reason => setError(t('failed', { message: reason?.message ?? String(reason) })))
          .finally(() => setPending(false));
      };
      const label = t('label');
      const status = active ? t('onStatus', { phase: view?.phaseLabel ?? '' }) : t('offStatus');
      return h(React.Fragment, null,
        h('style', { key: 'style' }, CSS),
        h('div', { className: 'ewfg-row', title: t('hint') },
          h('span', { className: 'ewfg-label' }, label),
          h('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': active,
            'aria-label': label,
            className: 'ewfg-switch',
            title: t('hint'),
            disabled: pending || !canRun,
            onClick: toggle,
          }, h('span', { className: 'ewfg-thumb', 'aria-hidden': 'true' })),
          h('span', { className: active ? 'ewfg-status is-on' : 'ewfg-status' }, status),
          error === '' ? null : h('span', { className: 'ewfg-error' }, error)
        )
      );
    }

    /** /workflow-gate 的宿主命令事件不进入对话 UI：只留隐藏标记，由上方 CSS 隐藏整条命令行。 */
    function HiddenGateCommandRow(props) {
      if (props?.node?.outcome?.kind === 'error') {
        const text = props.node.outcome.text ?? props.t?.('commandFailed') ?? 'Command failed';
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

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'engineering-workflow-gate: locale');
        ctx.slots.inject(COMMAND_VIEW_SLOT, () => ctx.slots.register({
          name: COMMAND_VIEW_SLOT,
          key: 'workflow-gate',
          locale: NS,
        }, HiddenGateCommandRow));
        ctx.inject(['remote', 'remote.commands'], child => {
          const runGateCommand = (sessionId, rawInput) => {
            const execute = child.remote?.commands?.execute;
            if (typeof execute !== 'function') return Promise.resolve({ ok: false, error: { message: 'remote commands are unavailable' } });
            return execute(sessionId, `/workflow-gate ${rawInput}`, []);
          };
          for (const name of [SLOT, HERO_OPTIONS_SLOT]) {
            child.slots.inject(name, () => child.slots.register({
              name,
              id: 'engineering-workflow-gate',
              order: 90,
              locale: NS,
              inject: () => ({ runGateCommand }),
            }, GateSwitch));
          }
        });
      },
    };
  },
});
