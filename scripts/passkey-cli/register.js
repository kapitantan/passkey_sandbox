async (page) => {
  const authenticator = page.passkeyCli
  if (!authenticator || authenticator.registeredCredentialId) {
    throw new Error('登録には追加直後の仮想認証器が必要。setup.js から順に実行する。')
  }

  const username = `playwright-${crypto.randomUUID()}`
  await page.locator('#username').fill(username, { timeout: 10_000 })
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) => response.url() === new URL('/api/register', page.url()).href
        && response.request().method() === 'POST',
      { timeout: 15_000 },
    ),
    page.getByRole('button', { name: 'passkey register', exact: true }).click({ timeout: 10_000 }),
  ])

  if (!response.ok()) {
    throw new Error(`パスキー登録失敗。POST /api/register が HTTP ${response.status()} を返した。`)
  }

  const { registerResponse } = await response.json()
  const credential = await authenticator.getCredential()
  if (registerResponse?.credentialId !== credential.credentialId || registerResponse.username !== username) {
    throw new Error('サーバーの登録結果と仮想認証器の資格情報またはユーザー名が一致しない。')
  }
  if (credential.rpId !== 'localhost' || !credential.isResidentCredential) {
    throw new Error('localhost 用の発見可能な資格情報が作成されなかった。')
  }

  await page.getByRole('row').filter({
    has: page.getByRole('cell', { name: credential.credentialId, exact: true }),
  }).getByRole('cell', { name: username, exact: true }).waitFor({ timeout: 10_000 })

  authenticator.registeredCredentialId = credential.credentialId
  return { username, ...credential }
}
