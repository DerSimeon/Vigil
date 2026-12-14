import * as z from 'zod'

/** Public: unsubscribe a webhook. Knowing the URL is the proof. */
export default defineEventHandler(async (event) => {
  const { url } = await readValidatedBody(event, z.object({ url: z.string().max(300) }).parse)
  return { removed: await unsubscribe(url) }
})
