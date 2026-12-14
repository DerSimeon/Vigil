<script setup lang="ts">
definePageMeta({ layout: 'admin' })
useSeoMeta({ title: 'Workers' })

type Worker = { id: string, name: string, lastSeenAt: string | null, lastPollAt: string | null, online: boolean, monitorCount: number }
const toast = useToast()
const editor = useEditor()
const { data: workers, refresh } = await useFetch<Worker[]>('/api/workers', { default: () => [] })

let timer: ReturnType<typeof setInterval>
onMounted(() => { timer = setInterval(refresh, 15_000) })
onBeforeUnmount(() => clearInterval(timer))

function statusOf(w: Worker) {
  if (!w.lastSeenAt) return { color: 'neutral' as const, label: 'Never reported' }
  return w.online ? { color: 'success' as const, label: 'Online' } : { color: 'error' as const, label: 'Offline' }
}

// Create / rename modal
const open = ref(false)
const editingId = ref<string | null>(null)
const state = reactive({ name: '' })
const form = useTemplateRef('form')
const saving = ref(false)
const error = ref('')
const created = ref<{ name: string, token: string } | null>(null)

function edit(w?: Worker) {
  editingId.value = w?.id ?? null
  state.name = w?.name ?? ''
  error.value = ''
  open.value = true
}

async function save() {
  saving.value = true
  error.value = ''
  form.value?.clear()
  try {
    if (editingId.value) {
      await $fetch(`/api/workers/${editingId.value}`, { method: 'PUT', body: state })
      toast.add({ title: 'Worker renamed', color: 'success' })
    } else {
      const { token } = await $fetch<{ id: string, token: string }>('/api/workers', { method: 'POST', body: state })
      created.value = { name: state.name, token }
    }
    open.value = false
    await refresh()
  } catch (e) {
    const { message, issues } = apiError(e)
    error.value = issues.length ? '' : message
    form.value?.setErrors(issues.map(i => ({ name: i.path, message: i.message })))
  } finally {
    saving.value = false
  }
}

const compose = computed(() => created.value && `services:
  vigil-worker:
    image: ghcr.io/dersimeon/vigil:latest
    command: ["bun", ".output/worker.mjs"]
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "bun", ".output/worker.mjs", "--healthcheck"]
      interval: 30s
      start_period: 30s
    environment:
      VIGIL_URL: ${import.meta.client ? window.location.origin : ''}
      VIGIL_WORKER_TOKEN: ${created.value.token}
    networks: [internal]
networks:
  internal:
    external: true
    name: internal # the Docker network of the services to check`)

async function copy(text: string) {
  await navigator.clipboard.writeText(text)
  toast.add({ title: 'Copied', color: 'success' })
}

const deleting = ref<Worker | null>(null)
async function remove() {
  try {
    await $fetch(`/api/workers/${deleting.value!.id}`, { method: 'DELETE' })
    toast.add({ title: 'Worker deleted', color: 'success' })
    deleting.value = null
    await refresh()
  } catch (e) {
    toast.add({ title: apiError(e).message, color: 'error' })
  }
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-xl font-semibold">Workers</h1>
        <p class="text-sm text-muted">Run checks inside networks Vigil can't reach. Add them to monitors under "Checked from".</p>
      </div>
      <UButton v-if="editor && workers.length" icon="i-lucide-plus" @click="edit()">New worker</UButton>
    </div>

    <UEmpty
      v-if="!workers.length"
      icon="i-lucide-server"
      title="No workers yet"
      :description="editor ? 'Create one, start it next to the services to check, then assign monitors to it.' : 'An editor has not added any workers yet.'"
      :actions="editor ? [{ label: 'New worker', icon: 'i-lucide-plus', onClick: () => edit() }] : []"
    />

    <ul v-else class="divide-y divide-default rounded-lg border border-default">
      <li v-for="w in workers" :key="w.id" class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <UIcon name="i-lucide-server" class="size-5 shrink-0 text-muted" />
        <div class="min-w-0 flex-1">
          <p class="font-medium">
            {{ w.name }}
            <UBadge :color="statusOf(w).color" variant="subtle" size="sm" class="ms-1">{{ statusOf(w).label }}</UBadge>
          </p>
          <p class="text-xs text-muted">
            {{ w.monitorCount }} {{ w.monitorCount === 1 ? 'monitor' : 'monitors' }}
            <template v-if="w.lastSeenAt"> · last result <NuxtTime :datetime="w.lastSeenAt" relative /></template>
            <template v-if="w.lastPollAt"> · last poll <NuxtTime :datetime="w.lastPollAt" relative /></template>
          </p>
        </div>
        <div v-if="editor" class="flex gap-1">
          <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-pencil" :aria-label="`Rename ${w.name}`" @click="edit(w)" />
          <UButton color="error" variant="ghost" size="sm" icon="i-lucide-trash-2" :aria-label="`Delete ${w.name}`" @click="deleting = w" />
        </div>
      </li>
    </ul>

    <UModal v-model:open="open" :title="editingId ? 'Rename worker' : 'New worker'">
      <template #body>
        <UForm ref="form" :state="state" class="space-y-4" @submit="save">
          <UFormField label="Name" name="name" required help="Where it runs, e.g. the host or network.">
            <UInput v-model="state.name" placeholder="Game host" class="w-full" />
          </UFormField>
          <UAlert v-if="error" color="error" variant="subtle" :title="error" />
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="ghost" @click="open = false">Cancel</UButton>
            <UButton type="submit" :loading="saving">{{ editingId ? 'Save' : 'Create worker' }}</UButton>
          </div>
        </UForm>
      </template>
    </UModal>

    <UModal :open="!!created" :title="`Worker ${created?.name} created`" description="Copy it now: it is not shown again." @update:open="v => !v && (created = null)">
      <template #body>
        <div v-if="created" class="space-y-4">
          <UFormField label="Token">
            <div class="flex gap-2">
              <UInput :model-value="created.token" readonly class="w-full font-mono" />
              <UButton color="neutral" variant="outline" icon="i-lucide-copy" aria-label="Copy token" @click="copy(created.token)" />
            </div>
          </UFormField>
          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <p class="text-sm font-medium">docker-compose.yml on the other host</p>
              <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-copy" @click="copy(compose!)">Copy</UButton>
            </div>
            <pre class="overflow-x-auto rounded-md bg-elevated p-3 text-xs">{{ compose }}</pre>
            <p class="text-xs text-muted">Set the network name, then <code>docker compose up -d</code>. Use that network's service names as monitor hosts.</p>
          </div>
        </div>
      </template>
    </UModal>

    <UModal :open="!!deleting" :title="`Delete ${deleting?.name}?`" description="Its token stops working. Its monitors will be checked by Vigil again." @update:open="v => !v && (deleting = null)">
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="deleting = null">Cancel</UButton>
          <UButton color="error" @click="remove">Delete worker</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
