async (page) => {
  if (page.passkeyCli) {
    throw new Error('仮想認証器は設定済み。最初から試すにはブラウザーを開き直す。')
  }

  await page.getByRole('button', { name: 'passkey register', exact: true }).waitFor({ timeout: 10_000 })

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const options = {
    protocol: 'ctap2',
    transport: 'internal',
    hasResidentKey: true,
    hasUserVerification: true,
    isUserVerified: true,
    automaticPresenceSimulation: true,
  }
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options })

  // CLI デーモン上の Page に保持し、後続の run-code から同じ認証器を参照する。
  page.passkeyCli = {
    registeredCredentialId: null,
    async getCredential() {
      const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId })
      if (credentials.length !== 1) {
        throw new Error(`仮想認証器の資格情報は1件を想定。実際は ${credentials.length} 件。`)
      }

      // CDP の Base64 を、WebAuthn API とサーバーが使う Base64URL にそろえる。
      const { credentialId, isResidentCredential, rpId, signCount } = credentials[0]
      return {
        credentialId: Buffer.from(credentialId, 'base64').toString('base64url'),
        isResidentCredential,
        rpId,
        signCount,
      }
    },
  }

  return { authenticatorId, ...options }
}
