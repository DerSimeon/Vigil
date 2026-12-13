<script setup lang="ts">
definePageMeta({ layout: 'admin', middleware: 'editor' })
useSeoMeta({ title: 'Notifiers' })

type Notifier = { id: string, name: string, type: 'DISCORD' | 'GRAFANA_IRM', enabled: boolean, monitors: number, host: string }
const toast = useToast()
const { data: notifiers, refresh } = await useFetch<Notifier[]>('/api/notifiers', { default: () => [] })
const TYPE = { DISCORD: { label: 'Discord', icon: 'i-simple-icons-discord' }, GRAFANA_IRM: { label: 'Grafana IRM', icon: 'i-simple-icons-grafana' } } as const

// Create / edit modal
const open = ref(false)
const editingId = ref<string | null>(null)
const state = reactive({ name: '', type: 'DISCORD' as Notifier['type'], webhookUrl: '', enabled: true })
const form = useTemplateRef('form')
const saving = ref(false)
const error = ref('')

function edit(n?: Notifier) {
  editingId.value = n?.id ?? null
  Object.assign(state, { name: n?.name ?? '', type: n?.type ?? 'DISCORD', webhookUrl: '', enabled: n?.enabled ?? true })
  error.value = ''
  open.value = true
}

async function save() {
  saving.value = true
  error.value = ''
  form.value?.clear()
  try {
    await $fetch(editingId.value ? `/api/notifiers/${editingId.value}` : '/api/notifiers', { method: editingId.value ? 'PUT' : 'POST', body: state })
    open.value = false
    toast.add({ title: 'Notifier saved', color: 'success' })
    await refresh()
  } catch (e) {
    const { message, issues } = apiError(e)
    error.value = issues.length ? '' : message // field errors show under their field
    form.value?.setErrors(issues.map(i => ({ name: i.path, message: i.message })))
  } finally {
    saving.value = false
  }
}

const testing = ref<string | null>(null)
async function test(n: Notifier) {
  testing.value = n.id
  try {
    await $fetch(`/api/notifiers/${n.id}/test`, { method: 'POST' })
    toast.add({ title: `Test sent to ${n.name}`, description: n.type === 'DISCORD' ? 'Check the channel.' : 'An alert group opened and resolved in IRM.', color: 'success' })
  } catch (e) {
    toast.add({ title: apiError(e).message, color: 'error' })
  } finally {
    testing.value = null
  }
}

const deleting = ref<Notifier | null>(null)
async function remove() {
  try {
    await $fetch(`/api/notifiers/${deleting.value!.id}`, { method: 'DELETE' })
    toast.add({ title: 'Notifier deleted', color: 'success' })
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
        <h1 class="text-xl font-semibold">Notifiers</h1>
        <p class="text-sm text-muted">Where down and recovery alerts go. Pick them per monitor.</p>
      </div>
      <UButton v-if="notifiers.length" icon="i-lucide-plus" @click="edit()">New notifier</UButton>
    </div>

    <UEmpty
      v-if="!notifiers.length"
      icon="i-lucide-bell"
      title="No notifiers yet"
      description="Add a Discord webhook or a Grafana IRM integration, then choose it on your monitors."
      :actions="[{ label: 'New notifier', icon: 'i-lucide-plus', onClick: () => edit() }]"
    />

    <ul v-else class="divide-y divide-default rounded-lg border border-default">
      <li v-for="n in notifiers" :key="n.id" class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <UIcon :name="TYPE[n.type].icon" class="size-5 shrink-0 text-muted" />
        <div class="min-w-0 flex-1">
          <p class="font-medium">
            {{ n.name }}
            <UBadge v-if="!n.enabled" color="neutral" variant="subtle" size="sm" class="ms-1">Off</UBadge>
          </p>
          <p class="text-xs text-muted">{{ TYPE[n.type].label }} · <span class="font-mono">{{ n.host }}</span> · {{ n.monitors }} {{ n.monitors === 1 ? 'monitor' : 'monitors' }}</p>
        </div>
        <div class="flex gap-1">
          <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-send" :loading="testing === n.id" @click="test(n)">Send test</UButton>
          <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-pencil" :aria-label="`Edit ${n.name}`" @click="edit(n)" />
          <UButton color="error" variant="ghost" size="sm" icon="i-lucide-trash-2" :aria-label="`Delete ${n.name}`" @click="deleting = n" />
        </div>
      </li>
    </ul>

    <UModal v-model:open="open" :title="editingId ? 'Edit notifier' : 'New notifier'">
      <template #body>
        <UForm ref="form" :state="state" class="space-y-4" @submit="save">
          <UFormField label="Name" name="name" required>
            <UInput v-model="state.name" placeholder="#status channel" class="w-full" />
          </UFormField>
          <UFormField label="Type" name="type">
            <USelect v-model="state.type" :items="[{ label: 'Discord', value: 'DISCORD' }, { label: 'Grafana IRM', value: 'GRAFANA_IRM' }]" class="w-full" />
          </UFormField>
          <UFormField
            label="Webhook URL"
            name="webhookUrl"
            :required="!editingId"
            :help="state.type === 'DISCORD' ? 'Channel settings → Integrations → Webhooks → Copy URL.' : 'In IRM: Integrations → New → Webhook (formatted). Copy its URL.'"
          >
            <UInput v-model="state.webhookUrl" type="password" autocomplete="off" :placeholder="editingId ? '•••••••• (unchanged)' : 'https://…'" class="w-full font-mono" />
          </UFormField>
          <USwitch v-model="state.enabled" label="Send alerts" />
          <UAlert v-if="error" color="error" variant="subtle" :title="error" />
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="ghost" @click="open = false">Cancel</UButton>
            <UButton type="submit" :loading="saving">Save</UButton>
          </div>
        </UForm>
      </template>
    </UModal>

    <UModal :open="!!deleting" :title="`Delete ${deleting?.name}?`" description="Monitors using it stop alerting there." @update:open="v => !v && (deleting = null)">
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="deleting = null">Cancel</UButton>
          <UButton color="error" @click="remove">Delete notifier</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
