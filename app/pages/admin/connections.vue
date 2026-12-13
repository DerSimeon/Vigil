<script setup lang="ts">
definePageMeta({ layout: 'admin' })
useSeoMeta({ title: 'AI access' })

const editor = useEditor()
const toast = useToast()
const { data: grants, refresh } = await useFetch('/api/grants', { default: () => [] })
const addCommand = `claude mcp add --transport http vigil ${useRequestURL().origin}/mcp`

type Grant = (typeof grants.value)[number]
const revoking = ref<Grant | null>(null)
async function revoke() {
  try {
    await $fetch(`/api/grants/${revoking.value!.id}`, { method: 'DELETE' })
    toast.add({ title: `${revoking.value!.clientName} signed out`, color: 'success' })
    revoking.value = null
    await refresh()
  } catch (e) {
    toast.add({ title: apiError(e).message, color: 'error' })
  }
}

async function copy() {
  await navigator.clipboard.writeText(addCommand)
  toast.add({ title: 'Copied', color: 'success' })
}
</script>

<template>
  <div class="space-y-6">
    <div>
      <h1 class="text-xl font-semibold">AI access</h1>
      <p class="text-sm text-muted">
        AI clients signed in to the MCP server{{ editor ? '' : ' as you' }}. They act with their user's role: editors' AIs can post incidents and schedule maintenance.
      </p>
    </div>

    <UEmpty
      v-if="!grants.length"
      icon="i-lucide-bot"
      title="No AI is connected"
      description="Add the server to an MCP client, then choose Authenticate. A browser page opens to sign in and approve."
    />

    <ul v-else class="divide-y divide-default rounded-lg border border-default">
      <li v-for="g in grants" :key="g.id" class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <UIcon name="i-lucide-bot" class="size-5 shrink-0 text-muted" />
        <div class="min-w-0 flex-1">
          <p class="font-medium">
            {{ g.clientName }}
            <span class="font-mono text-xs font-normal text-muted">{{ g.clientHost }}</span>
          </p>
          <p class="text-xs text-muted">
            <template v-if="editor">{{ g.mine ? 'You' : g.userName }} · </template>
            <template v-if="g.lastUsedAt">used <NuxtTime :datetime="g.lastUsedAt" relative /></template>
            <template v-else>never used</template>
            · approved <NuxtTime :datetime="g.createdAt" date-style="medium" />
            · expires <NuxtTime :datetime="g.grantExpiresAt" date-style="medium" />
          </p>
        </div>
        <UButton color="error" variant="outline" size="sm" icon="i-lucide-log-out" @click="revoking = g">Revoke</UButton>
      </li>
    </ul>

    <div class="space-y-2">
      <p class="text-sm font-medium">Connect Claude Code</p>
      <div class="flex items-center gap-2 rounded-md border border-default bg-elevated px-3 py-2">
        <code class="min-w-0 flex-1 overflow-x-auto whitespace-nowrap text-sm">{{ addCommand }}</code>
        <UButton color="neutral" variant="ghost" size="sm" icon="i-lucide-copy" aria-label="Copy command" @click="copy" />
      </div>
      <p class="text-xs text-muted">Then run <code>/mcp</code>, pick vigil and choose Authenticate.</p>
    </div>

    <UModal
      :open="!!revoking"
      :title="`Revoke ${revoking?.clientName}?`"
      description="It stops working on its next request. To use it again, authenticate it again."
      @update:open="v => !v && (revoking = null)"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="revoking = null">Cancel</UButton>
          <UButton color="error" @click="revoke">Revoke access</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
