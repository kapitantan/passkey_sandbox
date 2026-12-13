async (page) => {
  const credentialId = page.passkeyCli?.registeredCredentialId
  if (!credentialId) {
    throw new Error('先に register.js で削除対象のパスキーを登録する。')
  }

  const deleteUrl = new URL(`/api/passkeys/${encodeURIComponent(credentialId)}`, page.url()).href
  const row = page.getByRole('row').filter({
    has: page.getByRole('cell', { name: credentialId, exact: true }),
  })
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) => response.url() === deleteUrl && response.request().method() === 'DELETE',
      { timeout: 15_000 },
    ),
    row.getByRole('button', { name: /^Delete passkey for / }).click({ timeout: 10_000 }),
  ])

  if (response.status() !== 204) {
    throw new Error(`パスキー削除失敗。DELETE API が HTTP ${response.status()} を返した。`)
  }
  await row.waitFor({ state: 'detached', timeout: 10_000 })

  const list = await page.request.get(new URL('/api/passkeys', page.url()).href, { timeout: 10_000 })
  if (!list.ok() || (await list.json()).passkeys.some((passkey) => passkey.credentialId === credentialId)) {
    throw new Error('削除したパスキーがサーバーの一覧から消えたことを確認できなかった。')
  }

  return { deleted: true, credentialId }
}
