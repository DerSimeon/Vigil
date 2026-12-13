<script setup lang="ts">
definePageMeta({ layout: 'admin' })
useSeoMeta({ title: 'Maintenance' })

const editor = useEditor()
const toast = useToast()
const { data: windows, refresh } = await useFetch('/api/maintenance', { default: () => [] })
const { data: monitors } = await useFetch('/api/monitors', { default: () => [] })
const monitorItems = computed(() => monitors.value.map(m => ({ label: m.name, value: m.id })))

type Window = (typeof windows.value)[number]
const now = ref(new Date())
let tick: ReturnType<typeof setInterval>
onMounted(() => (tick = setInterval(() => (now.value = new Date()), 30_000)))
onUnmounted(() => clearInterval(tick))
const phase = (w: Window) => (new Date(w.endsAt) <= now.value ? 'past' : new Date(w.startsAt) <= now.value ? 'running' : 'upcoming')
const groups = computed(() => [
  { title: 'Running now', list: windows.value.filter(w => phase(w) === 'running') },
  { title: 'Upcoming', list: windows.value.filter(w => phase(w) === 'upcoming').reverse() },
  { title: 'Ended, last 30 days', list: windows.value.filter(w => phase(w) === 'past') },
])

function announcedText(a: { sent: number, failed: number } | null) {
  if (!a) return undefined
  if (!a.sent && !a.failed) return 'No Discord notifier to announce to.'
  return `Posted to ${a.sent} Discord channel${a.sent === 1 ? '' : 's'}${a.failed ? `, ${a.failed} failed` : ''}.`
}

// <input type="datetime-local"> works in local time without a zone; the API wants ISO with one.
const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
const toIso = (local: string) => (local ? new Date(local).toISOString() : '')

const open = ref(false)
const editingId = ref<string | null>(null)
const state = reactive({ title: '', description: '', startsAt: '', endsAt: '', monitorIds: [] as string[], announce: false })
const form = useTemplateRef('form')
const saving = ref(false)
const error = ref('')

function openNew() {
  const start = new Date(Math.ceil(Date.now() / 900_000) * 900_000) // next quarter hour
  editingId.value = null
  Object.assign(state, { title: '', description: '', startsAt: toLocalInput(start), endsAt: toLocalInput(new Date(start.getTime() + 3_600_000)), monitorIds: [], announce: false })
  error.value = ''
  open.value = true
}

function openEdit(w: Window) {
  editingId.value = w.id
  Object.assign(state, {
    title: w.title, description: w.description ?? '', startsAt: toLocalInput(new Date(w.startsAt)), endsAt: toLocalInput(new Date(w.endsAt)),
    monitorIds: w.monitors.map(m => m.id), announce: false,
  })
  error.value = ''
  open.value = true
}

async function save() {
  saving.value = true
  error.value = ''
  form.value?.clear()
  try {
    const res = await $fetch(editingId.value ? `/api/maintenance/${editingId.value}` : '/api/maintenance', {
      method: editingId.value ? 'PUT' : 'POST',
      body: { ...state, description: state.description || undefined, startsAt: toIso(state.startsAt), endsAt: toIso(state.endsAt) },
    })
    toast.add({ title: editingId.value ? 'Maintenance saved' : 'Maintenance scheduled', description: announcedText(res.announced), color: 'success' })
    open.value = false
    await refresh()
  } catch (e) {
    const { message, issues } = apiError(e)
    error.value = issues.length ? '' : message // field errors show under their field
    form.value?.setErrors(issues.map(i => ({ name: i.path, message: i.message })))
  } finally {
    saving.value = false
  }
}

const ending = ref<Window | null>(null)
const endAnnounce = ref(false)
const endingRunning = computed(() => !!ending.value && phase(ending.value) === 'running')
async function end() {
  try {
    const res = await $fetch(`/api/maintenance/${ending.value!.id}/end`, { method: 'POST', body: { announce: endAnnounce.value } })
    toast.add({ title: res.result === 'ended' ? 'Maintenance ended' : 'Maintenance cancelled', description: announcedText(res.announced), color: 'success' })
    ending.value = null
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
        <h1 class="text-xl font-semibold">Maintenance</h1>
        <p class="text-sm text-muted">While a window runs, its monitors send no alerts and don't count against uptime.</p>
      </div>
      <UButton v-if="editor && windows.length" icon="i-lucide-plus" @click="openNew">Schedule</UButton>
    </div>

    <UEmpty
      v-if="!windows.length"
      icon="i-lucide-wrench"
      title="No maintenance in the last 30 days"
      :description="editor ? 'Schedule a window before restarts or updates so nobody gets paged and players know in advance.' : undefined"
      :actions="editor ? [{ label: 'Schedule maintenance', icon: 'i-lucide-plus', onClick: openNew }] : undefined"
    />

    <section v-for="g in groups" v-show="g.list.length" :key="g.title" class="space-y-3">
      <h2 class="text-sm font-medium text-muted">{{ g.title }}</h2>
      <ul class="divide-y divide-default rounded-lg border border-default">
        <li v-for="w in g.list" :key="w.id" class="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3">
          <UIcon name="i-lucide-wrench" class="mt-0.5 size-5 shrink-0" :class="phase(w) === 'running' ? 'text-info' : 'text-dimmed'" />
          <div class="min-w-0 flex-1">
            <p class="font-medium">{{ w.title }}</p>
            <p class="text-xs text-muted">
              <NuxtTime :datetime="w.startsAt" date-style="medium" time-style="short" />
              –
              <NuxtTime :datetime="w.endsAt" date-style="medium" time-style="short" />
              · {{ w.monitors.map(m => m.name).join(', ') || 'no monitors' }}
              · {{ w.author }}
            </p>
            <p v-if="w.description" class="mt-1 whitespace-pre-line text-sm">{{ w.description }}</p>
          </div>
          <div v-if="editor && phase(w) !== 'past'" class="flex gap-1">
            <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-pencil" :aria-label="`Edit ${w.title}`" @click="openEdit(w)" />
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              :icon="phase(w) === 'running' ? 'i-lucide-square' : 'i-lucide-x'"
              @click="ending = w; endAnnounce = false"
            >
              {{ phase(w) === 'running' ? 'End now' : 'Cancel' }}
            </UButton>
          </div>
        </li>
      </ul>
    </section>

    <UModal v-model:open="open" :title="editingId ? 'Edit maintenance' : 'Schedule maintenance'">
      <template #body>
        <UForm ref="form" :state="state" class="space-y-4" @submit="save">
          <UFormField label="Title" name="title" required>
            <UInput v-model="state.title" placeholder="Survival server update to 1.22" class="w-full" />
          </UFormField>
          <UFormField label="Description" name="description">
            <UTextarea v-model="state.description" :rows="3" autoresize placeholder="Optional, shown to players." class="w-full" />
          </UFormField>
          <div class="grid gap-4 sm:grid-cols-2">
            <UFormField label="Starts" name="startsAt" required>
              <UInput v-model="state.startsAt" type="datetime-local" class="w-full" />
            </UFormField>
            <UFormField label="Ends" name="endsAt" required>
              <UInput v-model="state.endsAt" type="datetime-local" class="w-full" />
            </UFormField>
          </div>
          <UFormField label="Affected monitors" name="monitorIds" required>
            <USelectMenu v-model="state.monitorIds" :items="monitorItems" value-key="value" multiple placeholder="Pick monitors" class="w-full" />
          </UFormField>
          <USwitch v-model="state.announce" label="Also post to Discord" :description="editingId ? 'Posts the new times to the Discord notifiers of these monitors.' : 'To the Discord notifiers of these monitors.'" />
          <UAlert v-if="error" color="error" variant="subtle" :title="error" />
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="ghost" @click="open = false">Cancel</UButton>
            <UButton type="submit" :loading="saving">{{ editingId ? 'Save' : 'Schedule' }}</UButton>
          </div>
        </UForm>
      </template>
    </UModal>

    <UModal
      :open="!!ending"
      :title="endingRunning ? `End “${ending?.title}” now?` : `Cancel “${ending?.title}”?`"
      :description="endingRunning ? 'Alerts and uptime counting resume for its monitors right away.' : 'It is removed from the status page.'"
      @update:open="v => !v && (ending = null)"
    >
      <template #body>
        <USwitch v-model="endAnnounce" label="Also post to Discord" />
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="ending = null">Back</UButton>
          <UButton @click="end">{{ endingRunning ? 'End now' : 'Cancel maintenance' }}</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
