async (page) => {
  const authenticator = page.passkeyCli
  if (!authenticator?.registeredCredentialId) {
    throw new Error('先に register.js で仮想認証器にパスキーを登録する。')
  }

  const before = await authenticator.getCredential()
  // CLI はモーダルが開くと run-code の結果を先に返すため、通知の内容をページ内で受け取る。
  const notification = await page.evaluateHandle(() => {
    const originalAlert = window.alert
    const state = { message: null, restore: () => { window.alert = originalAlert } }
    window.alert = (message) => { state.message = message }
    return state
  })

  try {
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) => response.url() === new URL('/api/login', page.url()).href
          && response.request().method() === 'POST',
        { timeout: 15_000 },
      ),
      page.getByRole('button', { name: 'passkey login', exact: true }).click({ timeout: 10_000 }),
    ])

    if (!response.ok() || (await response.json()).verified !== true) {
      throw new Error(`ログイン検証失敗。POST /api/login の HTTP ステータスは ${response.status()}。`)
    }
    const message = await page.waitForFunction((state) => state.message, notification, { timeout: 10_000 })
    if (await message.jsonValue() !== 'Login successful') {
      throw new Error('ログイン成功の通知を確認できなかった。')
    }

    const after = await authenticator.getCredential()
    if (response.request().postDataJSON().credential.id !== authenticator.registeredCredentialId
      || after.credentialId !== authenticator.registeredCredentialId
      || after.signCount <= before.signCount) {
      throw new Error('登録済みの資格情報による署名を確認できなかった。')
    }

    return { verified: true, credentialId: after.credentialId, signCountBefore: before.signCount, signCountAfter: after.signCount }
  } finally {
    await notification.evaluate((state) => state.restore())
    await notification.dispose()
  }
}
