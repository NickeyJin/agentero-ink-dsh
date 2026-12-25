/** Staged CLI & translation fields over the Host's `agentero-ink-host` entry. */
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import {
  SettingsFormModel,
  settingsTextField,
  type SettingsFieldSpec,
  type SettingsFieldState,
  type SettingsFormActions,
  type SettingsFormScope,
  type SettingsFormShell,
} from '@deepseek-ai/dsh-client-ui-primitives'

/** Fields this page edits; the knowledge base persists through its own validated route. */
export interface AgenteroCliSettings {
  followWorkspace?: boolean
  vault?: string
  agenteroBin?: string
  agenteroSettings?: string
  translationEngine?: string
  translationTargetLang?: string
  translationProvider?: string
  translationModel?: string
  translationApiKey?: string
  translationBaseUrl?: string
  translationOpenaiModel?: string
  translationExtraBody?: string
  translationSystemPrompt?: string
  translationUserPrompt?: string
}

/** Draft and shared form status. */
export interface AgenteroSettingsState extends SettingsFormShell {
  followWorkspace: SettingsFieldState
  vault: SettingsFieldState
  agenteroBin: SettingsFieldState
  agenteroSettings: SettingsFieldState
  translationEngine: SettingsFieldState
  translationTargetLang: SettingsFieldState
  translationProvider: SettingsFieldState
  translationModel: SettingsFieldState
  translationApiKey: SettingsFieldState
  translationBaseUrl: SettingsFieldState
  translationOpenaiModel: SettingsFieldState
  translationExtraBody: SettingsFieldState
  translationSystemPrompt: SettingsFieldState
  translationUserPrompt: SettingsFieldState
}

/** Registration-side observable and edit/save actions. */
export interface AgenteroSettingsFace extends SettingsFormActions {
  hooks: { agenteroSettings: SnapshotStore<AgenteroSettingsState> }
}

function settingsBooleanField(field: string, fallback: boolean): SettingsFieldSpec {
  return {
    field,
    format(value) {
      if (typeof value === 'boolean') return value ? 'true' : 'false'
      return fallback ? 'true' : 'false'
    },
    parse(text) {
      const trimmed = text.trim().toLowerCase()
      if (trimmed === '') return { kind: 'clear' }
      if (trimmed === 'true') return { kind: 'set', value: true }
      if (trimmed === 'false') return { kind: 'set', value: false }
      return undefined
    },
  }
}

const FIELDS = [
  settingsBooleanField('followWorkspace', true),
  settingsTextField('vault'),
  settingsTextField('agenteroBin'),
  settingsTextField('agenteroSettings'),
  settingsTextField('translationEngine'),
  settingsTextField('translationTargetLang'),
  settingsTextField('translationProvider'),
  settingsTextField('translationModel'),
  settingsTextField('translationApiKey'),
  settingsTextField('translationBaseUrl'),
  settingsTextField('translationOpenaiModel'),
  settingsTextField('translationExtraBody'),
  settingsTextField('translationSystemPrompt'),
  settingsTextField('translationUserPrompt'),
] as const

/** Stages CLI and Translation edits over the `agentero-ink-host` namespace. */
export class AgenteroSettingsModel {
  private readonly form: SettingsFormModel<AgenteroCliSettings>
  private readonly state: SnapshotStore<AgenteroSettingsState>

  /** @param scope - the shared configuration form of the `agentero-ink-host` entry. */
  constructor(scope: SettingsFormScope<AgenteroCliSettings>) {
    this.form = new SettingsFormModel(scope, [...FIELDS])
    this.state = this.form.bind(() => ({
      ...this.form.shell(),
      followWorkspace: this.form.field('followWorkspace'),
      vault: this.form.field('vault'),
      agenteroBin: this.form.field('agenteroBin'),
      agenteroSettings: this.form.field('agenteroSettings'),
      translationEngine: this.form.field('translationEngine'),
      translationTargetLang: this.form.field('translationTargetLang'),
      translationProvider: this.form.field('translationProvider'),
      translationModel: this.form.field('translationModel'),
      translationApiKey: this.form.field('translationApiKey'),
      translationBaseUrl: this.form.field('translationBaseUrl'),
      translationOpenaiModel: this.form.field('translationOpenaiModel'),
      translationExtraBody: this.form.field('translationExtraBody'),
      translationSystemPrompt: this.form.field('translationSystemPrompt'),
      translationUserPrompt: this.form.field('translationUserPrompt'),
    }))
  }

  /** Build the face the settings section injects. */
  inject(): AgenteroSettingsFace {
    return { hooks: { agenteroSettings: this.state }, ...this.form.actions() }
  }

  /** Release the entry subscription. */
  dispose(): void { this.form.dispose() }
}
