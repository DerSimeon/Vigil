<script setup lang="ts">
import { overrideFields, overridesShown, savedLocations } from '../../shared/locations'
import { configDefaults, monitorDefaults, MONITOR_TYPES, TYPE_LABELS, type MonitorType } from '../../shared/monitor-config'

/** Create (no `monitor`) or edit. The server validates; its issues land under the matching fields. */
const props = defineProps<{
  monitor?: {
    id: string, name: string, type: MonitorType, intervalSec: number, timeoutMs: number, failThreshold: number,
    enabled: boolean, public: boolean, config: Record<string, unknown>, notifiers: { id: string }[]
    group: string | null, position: number, downRule: 'ALL' | 'ANY'
    description: string | null, slowMs: number | null, translations: unknown
    locations: { workerId: string | null, target: Record<string, unknown> | null }[]
  }
}>()

const editing = !!props.monitor
const state = reactive({
  name: props.monitor?.name ?? '',
  description: props.monitor?.description ?? '',
  slowMs: props.monitor?.slowMs ?? null as number | null,
  translations: structuredClone(toRaw((props.monitor?.translations ?? {}) as Record<string, Record<string, string>>)),
  type: (props.monitor?.type ?? 'HTTP') as MonitorType,
  intervalSec: props.monitor?.intervalSec ?? monitorDefaults.intervalSec,
  timeoutMs: props.monitor?.timeoutMs ?? monitorDefaults.timeoutMs,
  failThreshold: props.monitor?.failThreshold ?? monitorDefaults.failThreshold,
  enabled: props.monitor?.enabled ?? monitorDefaults.enabled,
  public: props.monitor?.public ?? monitorDefaults.public,
  notifierIds: props.monitor?.notifiers.map(n => n.id) ?? [],
  locations: structuredClone(toRaw(props.monitor?.locations.map(l => ({ workerId: l.workerId, target: l.target ?? {} })) ?? [{ workerId: null, target: {} }])) as { workerId: string | null, target: Record<string, any> }[],
  downRule: props.monitor?.downRule ?? monitorDefaults.downRule,
  group: props.monitor?.group ?? '',
  position: props.monitor?.position ?? monitorDefaults.position,
  config: structuredClone(props.monitor?.config ?? configDefaults.HTTP) as Record<string, any>,
})

// New type, new settings (keeps host/port when both types have them).
watch(() => state.type, (type) => {
  for (const l of state.locations) l.target = {}
  const { host, port } = state.config
  state.config = { ...structuredClone(configDefaults[type]), ...(host !== undefined && 'host' in configDefaults[type] ? { host } : {}), ...(port && 'port' in configDefaults[type] && type !== 'SSL' && type !== 'MINECRAFT' ? { port } : {}) }
})

// One block per language in i18n/ besides English (the base text above). Empty fields fall back to English.
const { languages } = useI18n()
const otherLangs = computed(() => languages.value.filter(l => l.code !== 'en'))
watchEffect(() => { for (const l of otherLangs.value) state.translations[l.code] ??= {} })

const typeItems = MONITOR_TYPES.map(t => ({ label: TYPE_LABELS[t], value: t }))
const [{ data: notifiers }, { data: workers }, { data: monitorList }] = await Promise.all([
  useFetch('/api/notifiers', { default: () => [] }),
  useFetch('/api/workers', { default: () => [] }),
  useFetch('/api/monitors', { default: () => [] }),
])
// Location keys: VIGIL = Vigil (menus accept neither null nor ''), else the worker id.
const VIGIL = '@vigil'
const keyOf = (workerId: string | null) => workerId ?? VIGIL
const checkerItems = computed(() => [{ label: 'Vigil', value: VIGIL }, ...workers.value.map(w => ({ label: `Worker: ${w.name}`, value: w.id }))])
const checkerName = (key: string) => checkerItems.value.find(i => i.value === key)?.label ?? 'Unknown worker'
const selectedCheckers = computed({
  get: () => state.locations.map(l => keyOf(l.workerId)),
  set: (keys: string[]) => {
    state.locations = keys.map(k => state.locations.find(l => keyOf(l.workerId) === k) ?? { workerId: k === VIGIL ? null : k, target: {} })
  },
})
const vigilLocation = computed(() => state.locations.find(l => l.workerId === null))
const fields = computed(() => overrideFields(state.type))
const showOverrides = computed(() => overridesShown(state.type, state.locations))
const groupSuggestions = computed(() => [...new Set(monitorList.value.map(m => m.group).filter(Boolean))] as string[])

// HTTP helpers: header lines and status ranges as text.
const headersText = computed({
  get: () => Object.entries((state.config.headers ?? {}) as Record<string, string>).map(([k, v]) => `${k}: ${v}`).join('\n'),
  set: (text: string) => {
    state.config.headers = Object.fromEntries(text.split('\n').map(l => l.split(/:(.*)/s).map(s => s.trim())).filter(([k]) => k).map(([k, v]) => [k, v ?? '']))
  },
})
const statusText = computed({
  get: () => ((state.config.acceptedStatus ?? []) as string[]).join(', '),
  set: (text: string) => { state.config.acceptedStatus = text.split(/[\s,]+/).filter(Boolean) },
})

const form = useTemplateRef('form')
const saving = ref(false)
const error = ref('')
const testing = ref(false)
const testResult = ref<{ ok: boolean, latencyMs?: number, message?: string } | null>(null)

function showIssues(e: unknown) {
  const { message, issues } = apiError(e)
  error.value = message
  form.value?.setErrors(issues.map(i => ({ name: i.path, message: i.message })))
}

async function save() {
  saving.value = true
  error.value = ''
  form.value?.clear()
  try {
    const { id } = await $fetch<{ id: string }>(editing ? `/api/monitors/${props.monitor!.id}` : '/api/monitors', { method: editing ? 'PUT' : 'POST', body: { ...state, locations: savedLocations(state.type, state.locations) } })
    useToast().add({ title: editing ? 'Monitor saved' : 'Monitor created', color: 'success' })
    await navigateTo(`/admin/monitors/${id}`)
  } catch (e) {
    showIssues(e)
  } finally {
    saving.value = false
  }
}

async function test() {
  testing.value = true
  testResult.value = null
  error.value = ''
  form.value?.clear()
  try {
    testResult.value = await $fetch('/api/monitors/test', { method: 'POST', body: { type: state.type, config: state.config, timeoutMs: state.timeoutMs, monitorId: props.monitor?.id, target: showOverrides.value ? vigilLocation.value?.target : null } })
  } catch (e) {
    showIssues(e)
  } finally {
    testing.value = false
  }
}
</script>

<template>
  <UForm ref="form" :state="state" class="space-y-8" @submit="save">
    <section class="grid gap-4 sm:grid-cols-2">
      <UFormField label="Name" name="name" required>
        <UInput v-model="state.name" placeholder="Survival server" class="w-full" autofocus />
      </UFormField>
      <UFormField label="Type" name="type" :help="editing ? 'Changing the type resets its settings.' : undefined">
        <USelect v-model="state.type" :items="typeItems" class="w-full" />
      </UFormField>
    </section>
    <UFormField label="Short description" name="description" help="Shown under the name on the status page. Optional, up to 300 characters.">
      <UInput v-model="state.description" maxlength="300" placeholder="Where players connect" class="w-full" />
    </UFormField>

    <section class="space-y-4">
      <h2 class="text-sm font-semibold">What to check</h2>

      <template v-if="state.type === 'HTTP'">
        <div class="grid gap-4 sm:grid-cols-[8rem_1fr]">
          <UFormField label="Method" name="config.method">
            <USelect v-model="state.config.method" :items="['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']" class="w-full" />
          </UFormField>
          <UFormField label="URL" name="config.url" required>
            <UInput v-model="state.config.url" type="url" placeholder="https://example.com" class="w-full font-mono" />
          </UFormField>
        </div>
        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField label="Accepted status codes" name="config.acceptedStatus" help="Codes or ranges, e.g. 200-299, 301">
            <UInput v-model="statusText" class="w-full font-mono" />
          </UFormField>
          <UFormField label="Must contain" name="config.keyword" help="Optional text the response body must include">
            <UInput v-model="state.config.keyword" class="w-full" />
          </UFormField>
        </div>
        <UFormField label="Headers" name="config.headers" help="One per line: Name: value">
          <UTextarea v-model="headersText" :rows="2" class="w-full font-mono" placeholder="Authorization: Bearer …" />
        </UFormField>
        <UFormField v-if="!['GET', 'HEAD'].includes(state.config.method)" label="Body" name="config.body">
          <UTextarea v-model="state.config.body" :rows="3" class="w-full font-mono" />
        </UFormField>
        <div class="flex flex-wrap gap-6">
          <USwitch v-model="state.config.followRedirects" label="Follow redirects" />
          <USwitch v-model="state.config.ignoreTls" label="Ignore TLS errors" />
        </div>
      </template>

      <template v-else-if="state.type === 'POSTGRES'">
        <UFormField label="Connection string" name="config.connectionString" :required="!editing" :help="editing ? 'Leave empty to keep the stored one. Stored encrypted, never shown again.' : 'Stored encrypted, never shown again.'">
          <UInput v-model="state.config.connectionString" type="password" autocomplete="off" :placeholder="editing ? '•••••••• (unchanged)' : 'postgresql://user:password@host:5432/db'" class="w-full font-mono" />
        </UFormField>
        <UFormField label="Query" name="config.query" help="Must succeed. Use a read-only user.">
          <UInput v-model="state.config.query" class="w-full font-mono" />
        </UFormField>
      </template>

      <template v-else>
        <div class="grid gap-4 sm:grid-cols-[1fr_8rem]">
          <UFormField label="Host" name="config.host" required>
            <UInput v-model="state.config.host" :placeholder="state.type === 'MINECRAFT' ? 'play.example.com' : 'example.com'" class="w-full font-mono" />
          </UFormField>
          <UFormField v-if="state.type !== 'PING'" label="Port" name="config.port" required>
            <UInputNumber v-model="state.config.port" :min="1" :max="65535" :format-options="{ useGrouping: false }" class="w-full" />
          </UFormField>
          <UFormField v-else label="Pings" name="config.count">
            <UInputNumber v-model="state.config.count" :min="1" :max="10" class="w-full" />
          </UFormField>
        </div>
        <UFormField v-if="state.type === 'SSL'" label="Fail when it expires within" name="config.warnDays" help="Days">
          <UInputNumber v-model="state.config.warnDays" :min="0" :max="365" class="w-40" />
        </UFormField>
        <template v-if="state.type === 'UDP'">
          <div class="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <UFormField label="Payload to send" name="config.payload" help="UDP has no handshake: the target must reply to this">
              <UInput v-model="state.config.payload" class="w-full font-mono" :placeholder="state.config.encoding === 'hex' ? 'fffffffe' : 'ping'" />
            </UFormField>
            <UFormField label="Written as" name="config.encoding">
              <USelect v-model="state.config.encoding" :items="[{ label: 'Text', value: 'utf8' }, { label: 'Hex', value: 'hex' }]" class="w-full" />
            </UFormField>
          </div>
          <UFormField label="Reply must match" name="config.expect" help="Optional regular expression, tested against the reply in the same encoding">
            <UInput v-model="state.config.expect" class="w-full font-mono" />
          </UFormField>
        </template>
      </template>

      <div class="flex flex-wrap items-center gap-3">
        <UButton color="neutral" variant="outline" icon="i-lucide-play" :loading="testing" :disabled="!vigilLocation" @click="test">Test check</UButton>
        <p v-if="!vigilLocation" class="text-sm text-muted">Runs on the workers; save and watch the result.</p>
        <p v-if="testResult" class="flex items-center gap-1.5 text-sm" :class="testResult.ok ? 'text-success' : 'text-error'" role="status">
          <UIcon :name="testResult.ok ? 'i-lucide-check' : 'i-lucide-x'" />
          {{ testResult.ok ? 'Up' : 'Down' }}<template v-if="testResult.latencyMs != null"> · {{ testResult.latencyMs }} ms</template><template v-if="testResult.message"> · {{ testResult.message }}</template>
        </p>
      </div>
    </section>

    <section class="space-y-4">
      <h2 class="text-sm font-semibold">Where and how it shows</h2>
      <div class="grid gap-4 sm:grid-cols-2">
        <UFormField label="Checked from" name="locations" help="Workers check inside networks Vigil can't reach. Several = fewer false alarms.">
          <USelectMenu v-model="selectedCheckers" :items="checkerItems" value-key="value" multiple class="w-full" />
        </UFormField>
        <UFormField v-if="state.locations.length > 1" label="Down when" name="downRule">
          <USelect v-model="state.downRule" :items="[{ label: 'All online locations report down (fewer false alarms)', value: 'ALL' }, { label: 'Any location reports down', value: 'ANY' }]" class="w-full" />
        </UFormField>
      </div>
      <div v-if="showOverrides" class="space-y-2">
        <p class="text-sm text-muted">Address per location (optional: empty uses the one above, e.g. the name inside a Docker network)</p>
        <div v-for="(l, i) in state.locations" :key="keyOf(l.workerId)" class="grid items-start gap-2 sm:grid-cols-[10rem_1fr_8rem]">
          <span class="pt-1.5 text-sm font-medium">{{ checkerName(keyOf(l.workerId)) }}</span>
          <UFormField v-if="fields.includes('url')" :name="`locations.${i}.target`">
            <UInput v-model="l.target.url" :placeholder="state.config.url" class="w-full font-mono" />
          </UFormField>
          <UFormField v-if="fields.includes('host')" :name="`locations.${i}.target`">
            <UInput v-model="l.target.host" :placeholder="state.config.host" class="w-full font-mono" />
          </UFormField>
          <UInputNumber v-if="fields.includes('port')" v-model="l.target.port" :min="1" :max="65535" :placeholder="String(state.config.port ?? '')" :format-options="{ useGrouping: false }" class="w-full" />
        </div>
      </div>
      <div class="grid gap-4 sm:grid-cols-[1fr_8rem]">
        <UFormField label="Group" name="group" help="Section on the status page. Optional.">
          <UInput v-model="state.group" list="vigil-groups" placeholder="Network" class="w-full" />
          <datalist id="vigil-groups"><option v-for="g in groupSuggestions" :key="g" :value="g" /></datalist>
        </UFormField>
        <UFormField label="Position" name="position" help="Lower first">
          <UInputNumber v-model="state.position" :min="-1000" :max="1000" class="w-full" />
        </UFormField>
      </div>
      <USwitch v-if="state.type === 'MINECRAFT'" v-model="state.config.showPlayers" label="Show player count on status page" />
    </section>

    <section class="space-y-4">
      <h2 class="text-sm font-semibold">Schedule and alerts</h2>
      <div class="grid gap-4 sm:grid-cols-3">
        <UFormField label="Check every" name="intervalSec" help="Seconds, at least 15">
          <UInputNumber v-model="state.intervalSec" :min="15" :max="3600" :step="15" class="w-full" />
        </UFormField>
        <UFormField label="Timeout" name="timeoutMs" help="Milliseconds">
          <UInputNumber v-model="state.timeoutMs" :min="500" :max="60000" :step="500" class="w-full" />
        </UFormField>
        <UFormField label="Down after" name="failThreshold" help="Failed checks in a row">
          <UInputNumber v-model="state.failThreshold" :min="1" :max="20" class="w-full" />
        </UFormField>
      </div>
      <UFormField label="Slow above" name="slowMs" help="Milliseconds. Slow after 3 slow checks in a row: shown on the status page and alerted. Empty = off.">
        <UInputNumber v-model="state.slowMs" :min="1" :max="60000" :step="50" placeholder="Off" class="w-40" />
      </UFormField>
      <UFormField label="Alert to" name="notifierIds" :help="notifiers.length ? undefined : 'No notifiers yet. Add Discord or Grafana IRM under Notifiers.'">
        <USelectMenu
          v-model="state.notifierIds"
          :items="notifiers.map(n => ({ label: n.name, value: n.id, suffix: n.type === 'DISCORD' ? 'Discord' : 'Grafana IRM' }))"
          value-key="value"
          multiple
          placeholder="Nobody"
          class="w-full"
        />
      </UFormField>
      <div class="flex flex-wrap gap-6">
        <USwitch v-model="state.public" label="Show on public status page" />
        <USwitch v-model="state.enabled" label="Active" :description="state.enabled ? undefined : 'Paused: no checks, no alerts'" />
      </div>
    </section>

    <section v-if="otherLangs.length" class="space-y-4">
      <div>
        <h2 class="text-sm font-semibold">Translations</h2>
        <p class="text-sm text-muted">Optional. Visitors who read another language see these; empty fields show the English text.</p>
      </div>
      <fieldset v-for="l in otherLangs" :key="l.code" class="grid gap-4 rounded-lg border border-default p-4 sm:grid-cols-2">
        <legend class="px-1 text-sm font-medium">{{ l.name }}</legend>
        <UFormField label="Name" :name="`translations.${l.code}.name`">
          <UInput v-model="state.translations[l.code]!.name" :placeholder="state.name" maxlength="80" class="w-full" />
        </UFormField>
        <UFormField label="Group" :name="`translations.${l.code}.group`">
          <UInput v-model="state.translations[l.code]!.group" :placeholder="state.group" maxlength="80" class="w-full" />
        </UFormField>
        <UFormField label="Short description" :name="`translations.${l.code}.description`" class="sm:col-span-2">
          <UInput v-model="state.translations[l.code]!.description" :placeholder="state.description" maxlength="300" class="w-full" />
        </UFormField>
      </fieldset>
    </section>

    <UAlert v-if="error" color="error" variant="subtle" :title="error" />

    <div class="flex gap-2">
      <UButton type="submit" :loading="saving">{{ editing ? 'Save changes' : 'Create monitor' }}</UButton>
      <UButton color="neutral" variant="ghost" :to="editing ? `/admin/monitors/${monitor!.id}` : '/admin'">Cancel</UButton>
    </div>
  </UForm>
</template>
