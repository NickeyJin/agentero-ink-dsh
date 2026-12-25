/** Shared Agentero settings for the Settings dialog and Plugins page. */
import type { PluginConfigViewProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import {
  AlertCircle, BookOpen, Check, ChevronDown, ChevronRight, Download, ExternalLink,
  Eye, EyeOff, FolderOpen, FolderPlus, Github, Languages, LoaderCircle, Sparkles,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { AgenteroSettingsFace } from './settings-model'
import {
  applyClientOpenAiPreset,
  CLIENT_OPENAI_PRESETS,
  findUnknownPlaceholders,
  hasTextPlaceholder,
  matchClientOpenAiPreset,
  TARGET_LANG_CHOICES,
  type ClientTranslatePreset,
} from './translate-presets'
import { Button, buttonVariants } from '@/ui/button'
import { Input } from '@/ui/input'
import { cn } from '@/utils'

/** Vault facts the page reads before offering the native picker. */
export interface SettingsVault {
  path: string
  canPick: boolean
  followWorkspace?: boolean
  source?: 'workspace' | 'configured' | 'none'
  workspacePath?: string
}

/** Local CLI state reported by the Host; mirrors `cliStatus` on the Node side. */
export interface SettingsCliStatus {
  available: boolean
  /** False when the CLI predates the commands this plugin calls. */
  supported: boolean
  extendedExport?: boolean
  minimumVersion: string
  version: string | null
  bin: string | null
  source: 'configured' | 'managed' | null
  configured: string
  managedPath: string | null
  managedInstalled: boolean
  shimPath: string
  shimInstalled: boolean
  shimOnPath: boolean
  canInstall: boolean
  platform: string | null
  releasePageUrl: string
  installing: boolean
  installError: string | null
}

/** Host calls the page uses for the vault; the CLI & translation fields persist through the form face. */
export interface SettingsFace {
  loadVault(): Promise<SettingsVault>
  pickVault(): Promise<string | null>
  saveVault(path: string): Promise<void>
  setFollowWorkspace?(followWorkspace: boolean): Promise<void>
  createVault(path: string): Promise<void>
  loadCli(): Promise<SettingsCliStatus>
  installCli(): Promise<SettingsCliStatus>
  reload(): void
}

export type AgenteroFace = SettingsFace & AgenteroSettingsFace

export type AgenteroSettingsProps =
  PropsLocale<'agentero.settings'>
  & InjectFace<AgenteroFace>

export type SettingsLocaleKey =
  | 'pluginSummary'
  | 'nav' | 'vaultTitle' | 'vaultPlaceholder' | 'choose' | 'apply' | 'applying' | 'invalidVault'
  | 'followWorkspaceLabel' | 'followWorkspaceHint' | 'fallbackVaultLabel' | 'activeWorkspaceVault'
  | 'createVault' | 'creating' | 'createFailed'
  | 'cliTitle' | 'cliPlaceholder' | 'save' | 'saving' | 'saved' | 'saveFailed' | 'reset'
  | 'cliChecking' | 'cliReady' | 'cliMissing' | 'cliOutdated' | 'cliOutdatedHint' | 'cliUpdate' | 'cliStatusFailed'
  | 'install' | 'installing' | 'installFailed'
  | 'translateTitle' | 'translateDescription' | 'engineLabel' | 'targetLangLabel'
  | 'engineGroupSmart' | 'engineAuto' | 'engineHarness' | 'engineDesktop'
  | 'engineGroupFree' | 'engineIndex35b' | 'engineIndex2b' | 'engineTencent' | 'engineHuoshan' | 'engineGoogle' | 'engineBing' | 'engineCnki'
  | 'engineGroupApi' | 'engineOpenai' | 'engineDeepl'
  | 'presetsLabel' | 'presetsHint' | 'getApiKey'
  | 'baseUrlLabel' | 'baseUrlPlaceholder' | 'modelLabel' | 'modelPlaceholder'
  | 'apiKeyLabel' | 'apiKeyPlaceholder' | 'showKey' | 'hideKey'
  | 'harnessProviderLabel' | 'harnessProviderPlaceholder' | 'harnessModelLabel' | 'harnessModelPlaceholder' | 'harnessHint'
  | 'desktopPathLabel' | 'desktopPathPlaceholder' | 'desktopHint'
  | 'freeEngineHint'
  | 'promptsToggle' | 'systemPromptLabel' | 'systemPromptPlaceholder' | 'userPromptLabel' | 'userPromptPlaceholder'
  | 'promptUnknownVars' | 'promptMissingText'
  | 'promoTitle' | 'promoDescription' | 'promoGithub'
  | 'loadFailed' | 'unavailable'

export const en: Record<SettingsLocaleKey, string> = {
  nav: 'Agentero',
  pluginSummary: 'Configure the knowledge base, Agentero CLI, and paper translation models.',
  vaultTitle: 'Knowledge base',
  followWorkspaceLabel: 'Follow active session workspace by default',
  followWorkspaceHint: 'Automatically opens (or initializes) each DeepSeek Harness session workspace directory as its own Agentero vault.',
  fallbackVaultLabel: 'Fallback vault directory (used when workspace following is disabled or no workspace is active)',
  activeWorkspaceVault: 'Active workspace vault: {path}',
  vaultPlaceholder: '/path/to/vault',
  choose: 'Choose folder',
  apply: 'Apply',
  applying: 'Applying…',
  invalidVault: 'Choose an existing Agentero Vault folder.',
  createVault: 'New vault',
  creating: 'Creating…',
  createFailed: 'Could not create the vault.',
  cliTitle: 'Agentero CLI',
  cliPlaceholder: 'agentero',
  save: 'Save',
  saving: 'Saving…',
  saved: 'Saved',
  saveFailed: 'The Host did not accept this change.',
  reset: 'Reset to default',
  cliChecking: 'Checking…',
  cliReady: 'Ready',
  cliMissing: 'Not found',
  cliOutdated: 'Too old',
  cliOutdatedHint: 'This plugin needs Agentero CLI {version} or newer. Update it to list, import, and organize papers.',
  cliUpdate: 'Update',
  cliStatusFailed: 'Could not read the CLI status.',
  install: 'Install',
  installing: 'Installing…',
  installFailed: 'Could not install the CLI.',
  translateTitle: 'Paper Translation',
  translateDescription: 'Used for PDF full-page reflow, side-by-side comparison, and selection translation.',
  engineLabel: 'Translation engine',
  targetLangLabel: 'Target language',
  engineGroupSmart: 'Recommended',
  engineAuto: 'Auto (Harness model or Built-in Free MT)',
  engineHarness: 'Harness Default / Configured Model',
  engineDesktop: 'Agentero Desktop Settings (settings.json)',
  engineGroupFree: 'Built-in Free MT (No API Key)',
  engineIndex35b: 'Index-Translate 35B (Bilibili · Free)',
  engineIndex2b: 'Index-Translate 2B (Bilibili · Fast Free)',
  engineTencent: 'Tencent TranSmart (Free)',
  engineHuoshan: 'Volcengine Translate (Free)',
  engineGoogle: 'Google Translate (Free)',
  engineBing: 'Bing / Edge Translate (Free)',
  engineCnki: 'CNKI Academic Translate (Free)',
  engineGroupApi: 'Commercial & OpenAI-Compatible API',
  engineOpenai: 'OpenAI-Compatible / Built-in Model Presets',
  engineDeepl: 'DeepL API',
  presetsLabel: 'Built-in translation model presets',
  presetsHint: 'Click a preset to select OpenAI-Compatible mode and prefill Base URL & model.',
  getApiKey: 'Get API Key',
  baseUrlLabel: 'Base URL',
  baseUrlPlaceholder: 'https://api.openai.com/v1',
  modelLabel: 'Model',
  modelPlaceholder: 'MiniCPM5-2B / hy-mt3-lite / gpt-4o-mini',
  apiKeyLabel: 'API Key',
  apiKeyPlaceholder: 'sk-… (falls back to Agentero Desktop settings if blank)',
  showKey: 'Show API key',
  hideKey: 'Hide API key',
  harnessProviderLabel: 'Harness provider (optional)',
  harnessProviderPlaceholder: 'Follow active Harness model',
  harnessModelLabel: 'Harness model (optional)',
  harnessModelPlaceholder: 'Follow active Harness model',
  harnessHint: 'Leave both blank to use your active default model in DeepSeek Harness.',
  desktopPathLabel: 'Desktop settings.json path (optional)',
  desktopPathPlaceholder: '~/.config/agentero/settings.json',
  desktopHint: 'Reads provider, presets, API keys, and prompts from your Agentero Desktop configuration.',
  freeEngineHint: 'Works out of the box with zero API key required.',
  promptsToggle: 'Custom translation prompts',
  systemPromptLabel: 'System prompt / style preference',
  systemPromptPlaceholder: 'Optional preference (e.g. "Keep terminology concise") or custom {{targetLang}} academic template',
  userPromptLabel: 'User template (must contain {{text}} when set)',
  userPromptPlaceholder: '{{text}}',
  promptUnknownVars: 'Unknown placeholder(s): {names}. Supported: {{targetLang}}, {{sourceLang}}, {{text}}.',
  promptMissingText: 'Custom user template must include {{text}}.',
  promoTitle: 'Agentero for desktop',
  promoDescription: 'A local-first research workbench for papers, PDF reading, notes, and citations.',
  promoGithub: 'GitHub',
  loadFailed: 'Could not read the current knowledge base.',
  unavailable: 'These settings are not available in this deployment.',
}

export const zh: Record<SettingsLocaleKey, string> = {
  nav: 'Agentero',
  pluginSummary: '配置知识库、Agentero CLI 与论文翻译模型。',
  vaultTitle: '知识库',
  followWorkspaceLabel: '默认跟随当前会话工作区',
  followWorkspaceHint: '打开任意会话时自动打开（或初始化）当前工作区对应的 Agentero 文献与笔记库。',
  fallbackVaultLabel: '备用默认知识库目录（关闭工作区跟随时或无工作区时使用）',
  activeWorkspaceVault: '当前工作区知识库：{path}',
  vaultPlaceholder: '/path/to/vault',
  choose: '选择目录',
  apply: '应用',
  applying: '应用中…',
  invalidVault: '请选择一个有效的 Agentero Vault 目录。',
  createVault: '新建知识库',
  creating: '创建中…',
  createFailed: '无法创建知识库。',
  cliTitle: 'Agentero CLI',
  cliPlaceholder: 'agentero',
  save: '保存',
  saving: '保存中…',
  saved: '已保存',
  saveFailed: 'Host 没有接受这次修改。',
  reset: '恢复默认',
  cliChecking: '检查中…',
  cliReady: '可用',
  cliMissing: '未找到',
  cliOutdated: '版本过旧',
  cliOutdatedHint: '本插件需要 Agentero CLI {version} 或更高版本，请更新后再使用知识库功能。',
  cliUpdate: '更新',
  cliStatusFailed: '无法读取 CLI 状态。',
  install: '安装',
  installing: '安装中…',
  installFailed: '无法安装 CLI。',
  translateTitle: '论文翻译',
  translateDescription: '用于 PDF 全文重排译文、双栏对照阅读与划词翻译。',
  engineLabel: '翻译引擎',
  targetLangLabel: '目标语言',
  engineGroupSmart: '智能与宿主模型',
  engineAuto: '自动（优先 Harness 模型，未配置时使用内置免费翻译）',
  engineHarness: 'Harness 默认 / 指定模型',
  engineDesktop: '复用 Agentero 桌面端设置 (settings.json)',
  engineGroupFree: '内置免费翻译（免 API Key）',
  engineIndex35b: 'Index-Translate 35B（Bilibili · 免费学术推荐）',
  engineIndex2b: 'Index-Translate 2B（Bilibili · 免费极速）',
  engineTencent: '腾讯交互翻译 TranSmart（免费）',
  engineHuoshan: '火山翻译 Volcengine（免费）',
  engineGoogle: 'Google 翻译（免费）',
  engineBing: 'Bing / Edge 翻译（免费）',
  engineCnki: 'CNKI 知网学术翻译（免费）',
  engineGroupApi: '商业与 OpenAI 兼容模型接口',
  engineOpenai: 'OpenAI 兼容接口 / 内置翻译模型预设',
  engineDeepl: 'DeepL API',
  presetsLabel: '内置专用翻译模型预设',
  presetsHint: '点击预设可一键切换至 OpenAI 兼容模式并自动填入 Base URL 与模型名称。',
  getApiKey: '获取 API Key',
  baseUrlLabel: '接口地址 (Base URL)',
  baseUrlPlaceholder: 'https://api.openai.com/v1',
  modelLabel: '模型名称 (Model)',
  modelPlaceholder: 'MiniCPM5-2B / hy-mt3-lite / gpt-4o-mini',
  apiKeyLabel: 'API Key',
  apiKeyPlaceholder: 'sk-…（留空时可回退读取 Agentero 桌面端配置）',
  showKey: '显示 API Key',
  hideKey: '隐藏 API Key',
  harnessProviderLabel: 'Harness 提供方（可选）',
  harnessProviderPlaceholder: '跟随当前 Harness 默认模型',
  harnessModelLabel: 'Harness 模型 ID（可选）',
  harnessModelPlaceholder: '跟随当前 Harness 默认模型',
  harnessHint: '两项均留空时，自动使用 DeepSeek Harness 当前选中的默认模型。',
  desktopPathLabel: '桌面端 settings.json 路径（可选）',
  desktopPathPlaceholder: '~/.config/agentero/settings.json',
  desktopHint: '直接读取 Agentero 桌面版中配置的翻译服务、模型预设、密钥与提示词。',
  freeEngineHint: '无需配置任何 API Key，开箱即用。',
  promptsToggle: '自定义翻译提示词',
  systemPromptLabel: '系统提示词 / 风格偏好',
  systemPromptPlaceholder: '例如“译文简洁学术，保留专业术语英文缩写”或自定义 {{targetLang}} 模板',
  userPromptLabel: '用户消息模板（非空时须包含 {{text}}）',
  userPromptPlaceholder: '{{text}}',
  promptUnknownVars: '包含未知占位符：{names}。仅支持 {{targetLang}}、{{sourceLang}}、{{text}}。',
  promptMissingText: '自定义用户模板必须包含 {{text}} 占位符。',
  promoTitle: 'Agentero 桌面版',
  promoDescription: '本地优先的科研工作台：论文、PDF 阅读、笔记与引用集中在一处。',
  promoGithub: 'GitHub',
  loadFailed: '无法读取当前知识库。',
  unavailable: '当前部署不提供这项设置。',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'agentero.settings': SettingsLocaleKey
  }
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message !== '' ? error.message : fallback
}

const SELECT_CLASS =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-xs text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30'

const TEXTAREA_CLASS =
  'min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30'

/** One-line CLI verdict: installing, ready, too old, missing, or still unknown. */
function CliStatusBadge({ status, loading, t }: {
  status: SettingsCliStatus | null
  loading: boolean
  t: PropsLocale<'agentero.settings'>['t']
}) {
  if (status?.installing === true) {
    return <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <LoaderCircle className="size-3 animate-spin" aria-hidden />{t('installing')}
    </span>
  }
  if (status === null) {
    return <span className="text-xs text-muted-foreground">{loading ? t('cliChecking') : t('cliStatusFailed')}</span>
  }
  const version = status.version === null ? '' : ` · v${status.version}`
  if (!status.available) {
    return <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <AlertCircle className="size-3" aria-hidden />{t('cliMissing')}
    </span>
  }
  if (!status.supported) {
    return <span className="flex items-center gap-1 text-xs text-destructive" title={status.bin ?? undefined}>
      <AlertCircle className="size-3" aria-hidden />{t('cliOutdated')}{version}
    </span>
  }
  return <span className="flex items-center gap-1 text-xs text-muted-foreground" title={status.bin ?? undefined}>
    <Check className="size-3" aria-hidden />{t('cliReady')}{version} · {status.extendedExport ? 'CLI' : 'Local'} export
  </span>
}

// The plugin owner supplies a generic form; both entry points use our shared model instead.
export function AgenteroPluginSettings(props: AgenteroSettingsProps & PluginConfigViewProps) {
  if (props.view === 'summary') return <>{props.t('pluginSummary')}</>
  return <AgenteroSettings {...props} />
}

/** Render the shared knowledge base, CLI, and Paper Translation fields. */
export function AgenteroSettings(props: AgenteroSettingsProps) {
  const { t } = props
  const state = props.useAgenteroSettings(snapshot => snapshot)
  const [vault, setVault] = useState('')
  const [vaultDraft, setVaultDraft] = useState('')
  const [followWorkspace, setFollowWorkspace] = useState(true)
  const [togglingFollow, setTogglingFollow] = useState(false)
  const [activeWorkspaceVault, setActiveWorkspaceVault] = useState('')
  const [canPick, setCanPick] = useState(false)
  const [picking, setPicking] = useState(false)
  const [applying, setApplying] = useState(false)
  const [creating, setCreating] = useState(false)
  const [vaultError, setVaultError] = useState('')
  const [saved, setSaved] = useState(false)
  const [cli, setCli] = useState<SettingsCliStatus | null>(null)
  const [cliLoading, setCliLoading] = useState(true)
  const [cliError, setCliError] = useState('')
  const [installing, setInstalling] = useState(false)
  const [showApiKey, setShowApiKey] = useState(false)
  const [promptsOpen, setPromptsOpen] = useState(false)
  const saving = useRef(false)

  useEffect(() => {
    let cancelled = false
    props.loadVault().then((info) => {
      if (cancelled) return
      const configuredPath = state.vault.text.trim() !== ''
        ? state.vault.text.trim()
        : (info.source === 'configured' ? info.path : '')
      setVault(configuredPath)
      setVaultDraft(configuredPath)
      setFollowWorkspace(info.followWorkspace !== false)
      setActiveWorkspaceVault(info.source === 'workspace' ? info.path : '')
      setCanPick(info.canPick)
    }).catch((error: unknown) => {
      if (!cancelled) setVaultError(messageOf(error, t('loadFailed')))
    })
    return () => { cancelled = true }
  }, [props.loadVault, state.vault.text, t])

  useEffect(() => {
    let cancelled = false
    props.loadCli().then((status) => {
      if (!cancelled) setCli(status)
    }).catch((error: unknown) => {
      if (!cancelled) setCliError(messageOf(error, t('cliStatusFailed')))
    }).finally(() => {
      if (!cancelled) setCliLoading(false)
    })
    return () => { cancelled = true }
  }, [props.loadCli, t])

  useEffect(() => {
    if (state.saving) {
      saving.current = true
      setSaved(false)
      return
    }
    if (!saving.current) return
    saving.current = false
    if (!state.failed) setSaved(true)
  }, [state.saving, state.failed])

  useEffect(() => {
    if (!saved) return
    let cancelled = false
    props.loadCli().then((status) => {
      if (!cancelled) setCli(status)
    }).catch(() => {
      // The saved path stays visible; the next settings open retries the probe.
    })
    return () => { cancelled = true }
  }, [saved, props.loadCli])

  useEffect(() => {
    if (cli?.installing !== true) return
    let cancelled = false
    const timer = setInterval(() => {
      props.loadCli().then((status) => {
        if (!cancelled) setCli(status)
      }).catch(() => {
        // Keep the last known state; the next tick retries.
      })
    }, 2_000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [cli?.installing, props.loadCli])

  const busy = picking || applying || creating || togglingFollow
  const installingCli = installing || cli?.installing === true
  const cliFailure = cliError !== '' ? cliError : cli?.installError ?? ''
  const cliUnusable = cli === null || !cli.available || !cli.supported
  const draft = vaultDraft.trim()
  const vaultReady = draft !== vault && (draft !== '' || vault !== '') && !busy
  const disabled = !state.writable || state.saving
  const isZh = t('save') === '保存'

  const editField = (field: string, value: string): void => {
    props.edit(field, value)
    setSaved(false)
  }

  const toggleFollowWorkspace = async (next: boolean): Promise<void> => {
    setFollowWorkspace(next)
    setTogglingFollow(true)
    setVaultError('')
    try {
      if (props.setFollowWorkspace) {
        await props.setFollowWorkspace(next)
        const info = await props.loadVault()
        setActiveWorkspaceVault(info.source === 'workspace' ? info.path : '')
      } else {
        editField('followWorkspace', next ? 'true' : 'false')
      }
    } catch (error) {
      setFollowWorkspace(!next)
      setVaultError(messageOf(error, t('saveFailed')))
    } finally {
      setTogglingFollow(false)
    }
  }

  const rawEngine = state.translationEngine.text.trim() || 'auto'
  const targetLang = state.translationTargetLang.text.trim() || 'zh-CN'
  const baseUrlText = state.translationBaseUrl.text
  const openaiModelText = state.translationOpenaiModel.text
  const matchedPreset = matchClientOpenAiPreset(baseUrlText)
  const isFreeEngine = ['indextranslate', 'indextranslate2b', 'tencenttransmart', 'huoshanweb', 'google', 'bing', 'cnki'].includes(rawEngine)

  const systemUnknown = findUnknownPlaceholders(state.translationSystemPrompt.text)
  const userTrimmed = state.translationUserPrompt.text.trim()
  const userUnknown = findUnknownPlaceholders(userTrimmed)
  const userMissingText = userTrimmed !== '' && !hasTextPlaceholder(userTrimmed)
  const promptInvalid = systemUnknown.length > 0 || userUnknown.length > 0 || userMissingText

  const selectPreset = (preset: ClientTranslatePreset): void => {
    const patch = applyClientOpenAiPreset(preset, openaiModelText)
    editField('translationEngine', 'openaiCompatible')
    editField('translationBaseUrl', patch.baseUrl)
    if (patch.model !== undefined) {
      editField('translationOpenaiModel', patch.model)
    }
  }

  const pick = async (): Promise<void> => {
    setPicking(true)
    setVaultError('')
    try {
      const picked = await props.pickVault()
      if (picked !== null) setVaultDraft(picked)
    } catch (error) {
      setVaultError(messageOf(error, t('loadFailed')))
    } finally {
      setPicking(false)
    }
  }

  const applyVault = async (): Promise<void> => {
    if (!vaultReady) return
    setApplying(true)
    setVaultError('')
    try {
      await props.saveVault(draft)
      setVault(draft)
      if (!followWorkspace) props.reload()
    } catch (error) {
      const message = messageOf(error, t('saveFailed'))
      setVaultError(message === 'invalid vault' ? t('invalidVault') : message)
    } finally {
      setApplying(false)
    }
  }

  const createVault = async (): Promise<void> => {
    setCreating(true)
    setVaultError('')
    try {
      const picked = await props.pickVault()
      if (picked === null) return
      await props.createVault(picked)
      setVault(picked)
      setVaultDraft(picked)
      if (!followWorkspace) props.reload()
    } catch (error) {
      setVaultError(messageOf(error, t('createFailed')))
    } finally {
      setCreating(false)
    }
  }

  const installCli = async (): Promise<void> => {
    setInstalling(true)
    setCliError('')
    try {
      setCli(await props.installCli())
    } catch (error) {
      setCliError(messageOf(error, t('installFailed')))
      try { setCli(await props.loadCli()) } catch { /* keep the request error */ }
    } finally {
      setInstalling(false)
    }
  }

  const activeDocsUrl = rawEngine === 'deepl'
    ? 'https://www.deepl.com/pro-api'
    : (matchedPreset?.docsUrl ?? 'https://platform.openai.com/api-keys')

  return <div className="agentero-settings agentero-surface flex flex-col gap-6 py-1">
    <section className="flex flex-col gap-3">
      <h3 className="m-0 text-[0.875rem] font-normal">{t('vaultTitle')}</h3>

      <div className="flex items-start justify-between gap-3 rounded-xl border border-border bg-muted/20 p-3">
        <div className="flex flex-col gap-0.5">
          <label htmlFor="agentero-follow-workspace" className="cursor-pointer text-xs font-medium text-foreground">
            {t('followWorkspaceLabel')}
          </label>
          <p className="m-0 text-[11px] leading-relaxed text-muted-foreground">{t('followWorkspaceHint')}</p>
          {followWorkspace && activeWorkspaceVault !== '' ? (
            <p className="m-0 mt-1 truncate font-mono text-[11px] text-primary">
              {t('activeWorkspaceVault', { path: activeWorkspaceVault })}
            </p>
          ) : null}
        </div>
        <button
          id="agentero-follow-workspace"
          type="button"
          role="switch"
          aria-checked={followWorkspace}
          aria-label={t('followWorkspaceLabel')}
          disabled={busy}
          onClick={() => { void toggleFollowWorkspace(!followWorkspace) }}
          className={cn(
            'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
            followWorkspace ? 'bg-primary' : 'bg-input dark:bg-input/60',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'pointer-events-none block size-4 rounded-full bg-background shadow-xs transition-transform',
              followWorkspace ? 'translate-x-4' : 'translate-x-0.5',
            )}
          />
        </button>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="agentero-fallback-vault" className="text-xs text-muted-foreground">
          {t('fallbackVaultLabel')}
        </label>
        <div className="flex items-center gap-2">
          <Input
            id="agentero-fallback-vault"
            value={vaultDraft}
            aria-label={t('vaultTitle')}
            placeholder={t('vaultPlaceholder')}
            spellCheck={false}
            disabled={busy}
            className="font-mono text-xs"
            onChange={(event) => { setVaultDraft(event.target.value) }}
          />
          {canPick ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { void pick() }}>
            <FolderOpen aria-hidden />{t('choose')}
          </Button> : null}
          {canPick ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { void createVault() }}>
            <FolderPlus aria-hidden />{creating ? t('creating') : t('createVault')}
          </Button> : null}
          <Button type="button" size="sm" disabled={!vaultReady} onClick={() => { void applyVault() }}>
            {applying ? t('applying') : t('apply')}
          </Button>
        </div>
      </div>
      {vaultError !== '' ? <p role="status" className="text-xs text-destructive">{vaultError}</p> : null}
    </section>

    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-[0.875rem] font-normal">{t('cliTitle')}</h3>
        <div className="flex items-center gap-2">
          <CliStatusBadge status={cli} loading={cliLoading} t={t} />
          {state.available && cliUnusable
            ? <Button
              type="button"
              size="sm"
              disabled={installingCli || (cli !== null && !cli.canInstall)}
              onClick={() => { void installCli() }}
            >
              <Download aria-hidden />{installingCli ? t('installing') : cli?.supported === false ? t('cliUpdate') : t('install')}
            </Button>
            : null}
        </div>
      </div>
      {cli?.available === true && !cli.supported
        ? <p role="status" className="text-xs text-muted-foreground">{t('cliOutdatedHint', { version: cli.minimumVersion })}</p>
        : null}
      {!state.available
        ? <p role="status" className="text-xs text-muted-foreground">{t('unavailable')}</p>
        : <div className="flex items-center gap-2">
          <Input
            value={state.agenteroBin.text}
            aria-label={t('cliTitle')}
            placeholder={t('cliPlaceholder')}
            spellCheck={false}
            disabled={disabled}
            className="font-mono text-xs"
            onChange={(event) => { editField('agenteroBin', event.target.value) }}
          />
          {state.agenteroBin.overridden
            ? <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => { props.resetField('agenteroBin'); setSaved(false) }}>{t('reset')}</Button>
            : null}
        </div>}
      {cliFailure !== '' ? <p role="status" className="text-xs text-destructive">{cliFailure}</p> : null}
    </section>

    {state.available ? (
      <section className="flex flex-col gap-3 rounded-xl border border-border bg-muted/20 p-4">
        <div className="flex flex-col gap-1">
          <h3 className="m-0 flex items-center gap-2 text-[0.875rem] font-normal">
            <Languages className="size-4 text-muted-foreground" aria-hidden />
            {t('translateTitle')}
          </h3>
          <p className="m-0 text-xs text-muted-foreground">{t('translateDescription')}</p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="agentero-translate-engine" className="text-xs text-muted-foreground">{t('engineLabel')}</label>
            <select
              id="agentero-translate-engine"
              value={rawEngine}
              disabled={disabled}
              className={SELECT_CLASS}
              onChange={(event) => { editField('translationEngine', event.target.value) }}
            >
              <optgroup label={t('engineGroupSmart')}>
                <option value="auto">{t('engineAuto')}</option>
                <option value="harness">{t('engineHarness')}</option>
                <option value="desktop">{t('engineDesktop')}</option>
              </optgroup>
              <optgroup label={t('engineGroupFree')}>
                <option value="indextranslate">{t('engineIndex35b')}</option>
                <option value="indextranslate2b">{t('engineIndex2b')}</option>
                <option value="tencenttransmart">{t('engineTencent')}</option>
                <option value="huoshanweb">{t('engineHuoshan')}</option>
                <option value="google">{t('engineGoogle')}</option>
                <option value="bing">{t('engineBing')}</option>
                <option value="cnki">{t('engineCnki')}</option>
              </optgroup>
              <optgroup label={t('engineGroupApi')}>
                <option value="openaiCompatible">{t('engineOpenai')}</option>
                <option value="deepl">{t('engineDeepl')}</option>
              </optgroup>
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="agentero-translate-target" className="text-xs text-muted-foreground">{t('targetLangLabel')}</label>
            <select
              id="agentero-translate-target"
              value={targetLang}
              disabled={disabled}
              className={SELECT_CLASS}
              onChange={(event) => { editField('translationTargetLang', event.target.value) }}
            >
              {TARGET_LANG_CHOICES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {isZh ? choice.labelZh : choice.labelEn}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Sparkles className="size-3.5" aria-hidden />
              {t('presetsLabel')}
            </span>
            {(rawEngine === 'openaiCompatible' || rawEngine === 'deepl') ? (
              <a
                href={activeDocsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-primary no-underline hover:underline"
              >
                {t('getApiKey')}
                <ExternalLink className="size-3" aria-hidden />
              </a>
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {CLIENT_OPENAI_PRESETS.map((preset) => {
              const active = rawEngine === 'openaiCompatible' && matchedPreset?.id === preset.id
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => { selectPreset(preset) }}
                  className={cn(
                    'flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors',
                    active
                      ? 'border-primary bg-primary/8 text-foreground'
                      : 'border-border bg-background/60 text-foreground hover:bg-muted/60',
                    disabled && 'cursor-not-allowed opacity-50',
                  )}
                >
                  <span className="flex w-full items-center justify-between gap-1 text-xs font-medium">
                    <span className="truncate">{preset.label}</span>
                    {active ? <Check className="size-3.5 shrink-0 text-primary" aria-hidden /> : null}
                  </span>
                  <span className="w-full truncate font-mono text-[11px] text-muted-foreground">
                    {preset.model !== '' ? preset.model : preset.baseUrl.replace(/^https?:\/\//, '')}
                  </span>
                </button>
              )
            })}
          </div>
          <p className="m-0 text-[11px] text-muted-foreground">{t('presetsHint')}</p>
        </div>

        {isFreeEngine ? (
          <p className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Check className="size-3.5 text-primary" aria-hidden />
            {t('freeEngineHint')}
          </p>
        ) : null}

        {rawEngine === 'openaiCompatible' ? (
          <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="agentero-oai-baseurl" className="text-xs text-muted-foreground">{t('baseUrlLabel')}</label>
              <Input
                id="agentero-oai-baseurl"
                value={baseUrlText}
                placeholder={t('baseUrlPlaceholder')}
                spellCheck={false}
                disabled={disabled}
                className="font-mono text-xs"
                onChange={(event) => { editField('translationBaseUrl', event.target.value) }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="agentero-oai-model" className="text-xs text-muted-foreground">{t('modelLabel')}</label>
              <Input
                id="agentero-oai-model"
                value={openaiModelText}
                placeholder={t('modelPlaceholder')}
                spellCheck={false}
                disabled={disabled}
                className="font-mono text-xs"
                onChange={(event) => { editField('translationOpenaiModel', event.target.value) }}
              />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor="agentero-oai-key" className="text-xs text-muted-foreground">{t('apiKeyLabel')}</label>
              <div className="relative flex items-center">
                <Input
                  id="agentero-oai-key"
                  type={showApiKey ? 'text' : 'password'}
                  value={state.translationApiKey.text}
                  placeholder={t('apiKeyPlaceholder')}
                  spellCheck={false}
                  autoComplete="off"
                  disabled={disabled}
                  className="pr-8 font-mono text-xs"
                  onChange={(event) => { editField('translationApiKey', event.target.value) }}
                />
                <button
                  type="button"
                  aria-label={showApiKey ? t('hideKey') : t('showKey')}
                  onClick={() => { setShowApiKey((prev) => !prev) }}
                  className="absolute right-2 text-muted-foreground hover:text-foreground"
                >
                  {showApiKey ? <EyeOff className="size-3.5" aria-hidden /> : <Eye className="size-3.5" aria-hidden />}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {rawEngine === 'deepl' ? (
          <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="agentero-deepl-key" className="text-xs text-muted-foreground">{t('apiKeyLabel')}</label>
              <Input
                id="agentero-deepl-key"
                type={showApiKey ? 'text' : 'password'}
                value={state.translationApiKey.text}
                placeholder={t('apiKeyPlaceholder')}
                spellCheck={false}
                autoComplete="off"
                disabled={disabled}
                className="font-mono text-xs"
                onChange={(event) => { editField('translationApiKey', event.target.value) }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="agentero-deepl-baseurl" className="text-xs text-muted-foreground">{t('baseUrlLabel')}</label>
              <Input
                id="agentero-deepl-baseurl"
                value={baseUrlText}
                placeholder="https://api-free.deepl.com"
                spellCheck={false}
                disabled={disabled}
                className="font-mono text-xs"
                onChange={(event) => { editField('translationBaseUrl', event.target.value) }}
              />
            </div>
          </div>
        ) : null}

        {rawEngine === 'harness' ? (
          <div className="flex flex-col gap-2 pt-1">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="agentero-harness-provider" className="text-xs text-muted-foreground">{t('harnessProviderLabel')}</label>
                <Input
                  id="agentero-harness-provider"
                  value={state.translationProvider.text}
                  placeholder={t('harnessProviderPlaceholder')}
                  spellCheck={false}
                  disabled={disabled}
                  className="font-mono text-xs"
                  onChange={(event) => { editField('translationProvider', event.target.value) }}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="agentero-harness-model" className="text-xs text-muted-foreground">{t('harnessModelLabel')}</label>
                <Input
                  id="agentero-harness-model"
                  value={state.translationModel.text}
                  placeholder={t('harnessModelPlaceholder')}
                  spellCheck={false}
                  disabled={disabled}
                  className="font-mono text-xs"
                  onChange={(event) => { editField('translationModel', event.target.value) }}
                />
              </div>
            </div>
            <p className="m-0 text-[11px] text-muted-foreground">{t('harnessHint')}</p>
          </div>
        ) : null}

        {rawEngine === 'desktop' ? (
          <div className="flex flex-col gap-1.5 pt-1">
            <label htmlFor="agentero-desktop-settings" className="text-xs text-muted-foreground">{t('desktopPathLabel')}</label>
            <Input
              id="agentero-desktop-settings"
              value={state.agenteroSettings.text}
              placeholder={t('desktopPathPlaceholder')}
              spellCheck={false}
              disabled={disabled}
              className="font-mono text-xs"
              onChange={(event) => { editField('agenteroSettings', event.target.value) }}
            />
            <p className="m-0 text-[11px] text-muted-foreground">{t('desktopHint')}</p>
          </div>
        ) : null}

        <div className="border-t border-border/60 pt-2">
          <button
            type="button"
            onClick={() => { setPromptsOpen((prev) => !prev) }}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {promptsOpen ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
            {t('promptsToggle')}
          </button>
          {promptsOpen ? (
            <div className="mt-2.5 flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="agentero-sys-prompt" className="text-xs text-muted-foreground">{t('systemPromptLabel')}</label>
                <textarea
                  id="agentero-sys-prompt"
                  rows={3}
                  value={state.translationSystemPrompt.text}
                  placeholder={t('systemPromptPlaceholder')}
                  disabled={disabled}
                  className={TEXTAREA_CLASS}
                  onChange={(event) => { editField('translationSystemPrompt', event.target.value) }}
                />
                {systemUnknown.length > 0 ? (
                  <p role="status" className="m-0 text-xs text-destructive">
                    {t('promptUnknownVars', { names: systemUnknown.join(', ') })}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="agentero-user-prompt" className="text-xs text-muted-foreground">{t('userPromptLabel')}</label>
                <textarea
                  id="agentero-user-prompt"
                  rows={2}
                  value={state.translationUserPrompt.text}
                  placeholder={t('userPromptPlaceholder')}
                  disabled={disabled}
                  className={cn(TEXTAREA_CLASS, 'font-mono')}
                  onChange={(event) => { editField('translationUserPrompt', event.target.value) }}
                />
                {userUnknown.length > 0 ? (
                  <p role="status" className="m-0 text-xs text-destructive">
                    {t('promptUnknownVars', { names: userUnknown.join(', ') })}
                  </p>
                ) : userMissingText ? (
                  <p role="status" className="m-0 text-xs text-destructive">{t('promptMissingText')}</p>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          {state.dirty ? (
            <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => { props.discard(); setSaved(false) }}>
              {t('reset')}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            disabled={disabled || !state.dirty || state.invalid || promptInvalid}
            onClick={() => { props.save() }}
          >
            {state.saving ? t('saving') : t('save')}
          </Button>
        </div>
        {state.failed ? <p role="status" className="m-0 text-xs text-destructive">{t('saveFailed')}</p> : null}
        {saved && !state.failed ? (
          <p className="m-0 flex items-center justify-end gap-1 text-xs text-muted-foreground">
            <Check className="size-3" aria-hidden />{t('saved')}
          </p>
        ) : null}
      </section>
    ) : null}

    <section className="rounded-xl border border-border bg-muted/30 p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 flex items-center gap-2 text-[0.875rem] font-normal">
          <BookOpen className="size-4" aria-hidden />{t('promoTitle')}
        </h3>
        <a
          className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'no-underline')}
          href="https://github.com/poco-ai/Agentero"
          target="_blank"
          rel="noreferrer"
        >
          <Github aria-hidden />{t('promoGithub')}
        </a>
      </div>
      <p className="m-0 mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">{t('promoDescription')}</p>
    </section>
  </div>
}
