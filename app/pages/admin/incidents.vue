<script setup lang="ts">
import { IMPACT_LABELS, IMPACTS, OPEN_STATES, STATE_LABELS, STATES, type Impact, type IncidentState } from '#shared/status-posts'

definePageMeta({ layout: 'admin' })
useSeoMeta({ title: 'Incidents' })

const editor = useEditor()
const toast = useToast()
const { data: incidents, refresh } = await useFetch('/api/incidents', { default: () => [] })
const { data: monitors } = await useFetch('/api/monitors', { default: () => [] })
const monitorItems = computed(() => monitors.value.map(m => ({ label: m.name, value: m.id })))

const open = computed(() => incidents.value.filter(i => !i.resolvedAt))
const resolved = computed(() => incidents.value.filter(i => i.resolvedAt))

const IMPACT_COLOR = { MINOR: 'warning', MAJOR: 'warning', CRITICAL: 'error' } as const
const items = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map(v => ({ label: labels[v], value: v }))

/** Announcement result as a toast line. */
function announcedText(a: { sent: number, failed: number } | null) {
  if (!a) return undefined
  if (!a.sent && !a.failed) return 'No Discord notifier to announce to.'
  return `Posted to ${a.sent} Discord channel${a.sent === 1 ? '' : 's'}${a.failed ? `, ${a.failed} failed` : ''}.`
}

// One modal for "new incident" and "post update".
const modal = ref<'new' | 'update' | null>(null)
const target = ref<(typeof incidents.value)[number] | null>(null)
const state = reactive({
  title: '', message: '', impact: 'MINOR' as Impact, state: 'INVESTIGATING' as IncidentState, monitorIds: [] as string[], announce: false,
})
const form = useTemplateRef('form')
const saving = ref(false)
const error = ref('')

function openNew() {
  target.value = null
  Object.assign(state, { title: '', message: '', impact: 'MINOR', state: 'INVESTIGATING', monitorIds: [], announce: false })
  error.value = ''
  modal.value = 'new'
}

function openUpdate(i: (typeof incidents.value)[number]) {
  target.value = i
  Object.assign(state, { message: '', impact: i.impact, state: i.state, announce: false })
  error.value = ''
  modal.value = 'update'
}

async function save() {
  saving.value = true
  error.value = ''
  form.value?.clear()
  try {
    const res = modal.value === 'new'
      ? await $fetch('/api/incidents', { method: 'POST', body: state })
      : await $fetch(`/api/incidents/${target.value!.id}/updates`, { method: 'POST', body: { message: state.message, state: state.state, impact: state.impact, announce: state.announce } })
    toast.add({ title: modal.value === 'new' ? 'Incident posted' : 'Update posted', description: announcedText(res.announced), color: 'success' })
    modal.value = null
    await refresh()
  } catch (e) {
    const { message, issues } = apiError(e)
    error.value = issues.length ? '' : message // field errors show under their field
    form.value?.setErrors(issues.map(i => ({ name: i.path, message: i.message })))
  } finally {
    saving.value = false
  }
}

const deleting = ref<(typeof incidents.value)[number] | null>(null)
async function remove() {
  try {
    await $fetch(`/api/incidents/${deleting.value!.id}`, { method: 'DELETE' })
    toast.add({ title: 'Incident deleted', color: 'success' })
    deleting.value = null
    await refresh()
  } catch (e) {
    toast.add({ title: apiError(e).message, color: 'error' })
  }
}
</script>

<template>
  <div class="space-y-8">
    <div class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-xl font-semibold">Incidents</h1>
        <p class="text-sm text-muted">Posts on the public status page. Players read these, so write for them.</p>
      </div>
      <UButton v-if="editor && incidents.length" icon="i-lucide-plus" class="shrink-0" @click="openNew">New incident</UButton>
    </div>

    <UEmpty
      v-if="!incidents.length"
      icon="i-lucide-megaphone"
      title="No incidents in the last 30 days"
      :description="editor ? 'Post one when players should know something is wrong, even before a monitor notices.' : undefined"
      :actions="editor ? [{ label: 'New incident', icon: 'i-lucide-plus', onClick: openNew }] : undefined"
    />

    <section v-for="group in [{ title: 'Open', list: open }, { title: 'Resolved, last 30 days', list: resolved }]" v-show="group.list.length" :key="group.title" class="space-y-3">
      <h2 class="text-sm font-medium text-muted">{{ group.title }}</h2>
      <article v-for="i in group.list" :key="i.id" class="rounded-lg border border-default">
        <header class="flex flex-wrap items-start gap-x-4 gap-y-2 border-b border-default px-4 py-3">
          <div class="min-w-0 flex-1">
            <h3 class="font-medium">{{ i.title }}</h3>
            <p class="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <UBadge :color="i.resolvedAt ? 'success' : 'info'" variant="subtle" size="sm">{{ STATE_LABELS[i.state] }}</UBadge>
              <UBadge v-if="!i.resolvedAt" :color="IMPACT_COLOR[i.impact]" variant="outline" size="sm">{{ IMPACT_LABELS[i.impact] }} impact</UBadge>
              <span v-if="i.monitors.length">{{ i.monitors.map(m => m.name).join(', ') }}</span>
            </p>
          </div>
          <div v-if="editor" class="flex gap-1">
            <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-message-square-plus" @click="openUpdate(i)">
              {{ i.resolvedAt ? 'Reopen' : 'Post update' }}
            </UButton>
            <UButton color="error" variant="ghost" size="sm" icon="i-lucide-trash-2" :aria-label="`Delete ${i.title}`" @click="deleting = i" />
          </div>
        </header>
        <ol class="space-y-3 px-4 py-3">
          <li v-for="u in i.updates" :key="u.id" class="text-sm">
            <p class="text-xs text-muted">
              <span class="font-medium text-default">{{ STATE_LABELS[u.state] }}</span>
              · <NuxtTime :datetime="u.createdAt" date-style="medium" time-style="short" />
              · {{ u.author }}
            </p>
            <p class="mt-0.5 whitespace-pre-line">{{ u.message }}</p>
          </li>
        </ol>
      </article>
    </section>

    <UModal :open="!!modal" :title="modal === 'new' ? 'New incident' : `Update: ${target?.title}`" @update:open="v => !v && (modal = null)">
      <template #body>
        <UForm ref="form" :state="state" class="space-y-4" @submit="save">
          <UFormField v-if="modal === 'new'" label="Title" name="title" required>
            <UInput v-model="state.title" placeholder="Survival server is lagging" class="w-full" />
          </UFormField>
          <UFormField label="Message" name="message" required>
            <UTextarea v-model="state.message" :rows="4" autoresize placeholder="What players notice, and what you are doing about it." class="w-full" />
          </UFormField>
          <div class="grid gap-4 sm:grid-cols-2">
            <UFormField label="Status" name="state">
              <USelect v-model="state.state" :items="items(modal === 'new' ? OPEN_STATES : STATES, STATE_LABELS)" class="w-full" />
            </UFormField>
            <UFormField label="Impact" name="impact">
              <USelect v-model="state.impact" :items="items(IMPACTS, IMPACT_LABELS)" class="w-full" />
            </UFormField>
          </div>
          <UFormField v-if="modal === 'new'" label="Affected monitors" name="monitorIds" help="Only public monitors are named on the status page.">
            <USelectMenu v-model="state.monitorIds" :items="monitorItems" value-key="value" multiple placeholder="None" class="w-full" />
          </UFormField>
          <USwitch v-model="state.announce" label="Also post to Discord" description="To the Discord notifiers of the affected monitors, or all of them if none are picked." />
          <UAlert v-if="error" color="error" variant="subtle" :title="error" />
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="ghost" @click="modal = null">Cancel</UButton>
            <UButton type="submit" :loading="saving">{{ modal === 'new' ? 'Post incident' : 'Post update' }}</UButton>
          </div>
        </UForm>
      </template>
    </UModal>

    <UModal :open="!!deleting" :title="`Delete “${deleting?.title}”?`" description="It disappears from the status page with all its updates. To close an incident, post a Resolved update instead." @update:open="v => !v && (deleting = null)">
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="deleting = null">Cancel</UButton>
          <UButton color="error" @click="remove">Delete incident</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
