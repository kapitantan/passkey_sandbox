// import base64url from 'base64url'
// const decodeBase64Url = (value: Base64URLString): Uint8Array<ArrayBuffer> => Uint8Array.from(base64url.toBuffer(value))
import type { RegisterChallengeResponse } from './models'
import { Buffer } from 'buffer'
import { useCallback, useEffect, useRef, useState } from 'react'
import PasskeyDeleteButton from './PasskeyDeleteButton'


const decodeBase64Url = (value: Base64URLString): Uint8Array<ArrayBuffer> => {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
    return Uint8Array.from(Buffer.from(base64, 'base64'))
}
const encodeBase64Url = (value: Uint8Array<ArrayBuffer>): Base64URLString => {
    const base64 = Buffer.from(value).toString('base64')
    return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// credential.create用のPublicKeyCredentialCreationOptionsに変換する関数
const toCreationOptions = (challengeResponse: RegisterChallengeResponse): PublicKeyCredentialCreationOptions => ({
  challenge: decodeBase64Url(challengeResponse.challenge),
  authenticatorSelection: {
    authenticatorAttachment: "platform",//"cross-platform",
    residentKey: "required",//"discouraged", "preferred",
    // userVerification: "discouraged",//"preferred" ,"required", 
  },
  attestation: "none",//"indirect", "direct", "enterprise",
  rp: challengeResponse.rp,
  excludeCredentials: challengeResponse.excludeCredentials.map(({ type, id, transports }) => ({
    type,
    id: decodeBase64Url(id),
    // lib.dom の AuthenticatorTransport に "smart-card" が無い。未知の値はブラウザが無視する仕様なのでそのまま渡す
    transports: transports as AuthenticatorTransport[] | undefined,
  })),
  pubKeyCredParams: challengeResponse.pubKeyCredParams,
  timeout: challengeResponse.timeout,
  user: {
    id: decodeBase64Url(challengeResponse.user.id),
    name: challengeResponse.user.name,
    displayName: challengeResponse.user.displayName,
  },
})

// credential.get用のPublicKeyCredentialRequestOptionsに変換する関数
const toRequestOptions = (challengeResponse: RegisterChallengeResponse): PublicKeyCredentialRequestOptions => ({
    ...challengeResponse,
    challenge: decodeBase64Url(challengeResponse.challenge),
    timeout: challengeResponse.timeout,
    rpId: challengeResponse.rp.id,
    // userVerification: "discouraged",//"preferred", "required",
    // allowCredentials : [{
    //     id:decodeBase64Url(''),
    //     transports:["usb"], // "ble", | "hybrid" | "internal" | "nfc" | "usb"
    //     type: "public-key"
    // }],
})

type RawPasskey = {
    credentialId: string
    userId: string
    username: string
    publicKey?: { type?: string; data?: number[] } | Record<string, number> | string | null
    createdAt?: string
}

type RawChallenge = {
    challenge: string
    username: string
    expiredAt?: string
}

type DebugItem = {
    variable: string
    type: string
    value: string
}

const formatPublicKey = (publicKey: RawPasskey['publicKey']): string => {
    if (!publicKey) {
        return '-'
    }

    if (typeof publicKey === 'string') {
        return publicKey
    }

    if (publicKey.type === 'Buffer' && Array.isArray(publicKey.data)) {
        return `${publicKey.data.length} bytes`
    }

    // Prisma returns Bytes as a Uint8Array, serialized into numeric keys by JSON.
    const bytes = Object.entries(publicKey)
    if (bytes.length > 0 && bytes.every(([key, byte], index) => key === String(index) && typeof byte === 'number')) {
        return `${bytes.length} bytes`
    }

    return '-'
}

const formatDate = (value?: string): string => {
    if (!value) {
        return '-'
    }

    const date = new Date(value)
    if (Number.isNaN(date.getTime())) {
        return value
    }

    return date.toLocaleString('ja-JP')
}

const formatDebugValue = (value: unknown): string => {
    if (typeof value === 'string') {
        return value
    }

    try {
        return JSON.stringify(
            value,
            (_key, currentValue) => {
                if (currentValue instanceof Uint8Array) {
                    return `Uint8Array(length=${currentValue.length})`
                }

                if (currentValue instanceof ArrayBuffer) {
                    return `ArrayBuffer(byteLength=${currentValue.byteLength})`
                }

                return currentValue
            },
            2,
        )
    } catch {
        return String(value)
    }
}

const getCredentialSummary = (credential: Credential | null): Record<string, unknown> | null => {
    if (!credential) {
        return null
    }

    const publicKeyCredential = credential as PublicKeyCredential
    const response = publicKeyCredential.response

    const summary: Record<string, unknown> = {
        id: publicKeyCredential.id,
        type: publicKeyCredential.type,
        rawId: `ArrayBuffer(byteLength=${publicKeyCredential.rawId.byteLength})`,
    }

    if ('attestationObject' in response && 'clientDataJSON' in response) {
        const attestationResponse = response as AuthenticatorAttestationResponse
        summary.response = {
            clientDataJSON: `ArrayBuffer(byteLength=${attestationResponse.clientDataJSON.byteLength})`,
            attestationObject: `ArrayBuffer(byteLength=${attestationResponse.attestationObject.byteLength})`,
        }
        return summary
    }

    if ('authenticatorData' in response && 'signature' in response) {
        const assertionResponse = response as AuthenticatorAssertionResponse
        summary.response = {
            clientDataJSON: `ArrayBuffer(byteLength=${assertionResponse.clientDataJSON.byteLength})`,
            authenticatorData: `ArrayBuffer(byteLength=${assertionResponse.authenticatorData.byteLength})`,
            signature: `ArrayBuffer(byteLength=${assertionResponse.signature.byteLength})`,
            userHandle: assertionResponse.userHandle
                ? `ArrayBuffer(byteLength=${assertionResponse.userHandle.byteLength})`
                : null,
        }
        return summary
    }

    summary.response = 'Unknown response format'
    return summary
}

const createArgumentSnippet = `navigator.credentials.create({
    publicKey: {
        challenge: new Uint8Array([/* challenge bytes */]),
        rp: { name: 'example.com' },
        user: {
            id: new Uint8Array([/* user id bytes */]),
            name: 'alice',
            displayName: 'Alice',
        },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    },
})`

const getArgumentSnippet = `navigator.credentials.get({
    publicKey: {
        challenge: new Uint8Array([/* challenge bytes */]),
    },
})`

function useServerRecords<T>(resource: 'challenges' | 'passkeys') {
    const [items, setItems] = useState<T[] | null>(null)
    const [isLoading, setIsLoading] = useState(true)
    const [hasError, setHasError] = useState(false)
    const request = useRef<AbortController | null>(null)

    const refresh = useCallback(async () => {
        request.current?.abort()
        const controller = new AbortController()
        request.current = controller
        setIsLoading(true)
        setHasError(false)

        try {
            const response = await fetch(`/api/${resource}`, { signal: controller.signal })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)

            const data = await response.json()
            if (!Array.isArray(data[resource])) throw new Error(`Missing ${resource} list`)
            if (!controller.signal.aborted) setItems(data[resource])
        } catch {
            if (!controller.signal.aborted) setHasError(true)
        } finally {
            if (!controller.signal.aborted) setIsLoading(false)
        }
    }, [resource])

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- Loading state also covers manual refreshes and auth actions.
        void refresh()
        return () => request.current?.abort()
    }, [refresh])

    return { items, isLoading, hasError, refresh }
}

function RecordStatus({ items, isLoading, hasError, name }: {
    items: unknown[] | null
    isLoading: boolean
    hasError: boolean
    name: string
}) {
    return (
        <div role="status" className="record-status">
            {isLoading && items === null && <p>Loading {name}…</p>}
            {hasError && (
                <p className="record-error">
                    Could not load {name}. {items === null ? 'Use Refresh to retry.' : 'Showing the last loaded list.'}
                </p>
            )}
            {items?.length === 0 && !hasError && <p>No {name}.</p>}
        </div>
    )
}

function ChallengeExpiry({ expiredAt, now }: { expiredAt?: string; now: number }) {
    const expires = expiredAt ? Date.parse(expiredAt) : NaN
    if (!Number.isFinite(expires)) return <span>{formatDate(expiredAt)}</span>

    const seconds = Math.ceil((expires - now) / 1000)
    const remaining = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

    return (
        <>
            <time className="record-date" dateTime={expiredAt}>{formatDate(expiredAt)}</time>
            <span className={`expiry ${seconds > 0 ? 'expiry-active' : 'expiry-expired'}`}>
                {seconds > 0 ? `Expires in ${remaining}` : 'Expired'}
            </span>
        </>
    )
}

function ChallengeTable({ challenges }: { challenges: RawChallenge[] }) {
    const [now, setNow] = useState(Date.now)
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000)
        return () => window.clearInterval(timer)
    }, [])

    return (
        <table className="passkey-table" role="table" aria-labelledby="challenges-title">
            <thead className="visually-hidden">
                <tr><th scope="col">username</th><th scope="col">challenge</th><th scope="col">expiredAt</th></tr>
            </thead>
            <tbody role="rowgroup">
                {challenges.map((item) => (
                    <tr key={item.challenge} role="row" className="record challenge-record">
                        <td role="cell" className="record-user">
                            <span className="field-label" aria-hidden="true">Username</span>
                            <strong>{item.username || '-'}</strong>
                        </td>
                        <td role="cell" className="record-identifier">
                            <span className="field-label" aria-hidden="true">Challenge</span>
                            <code>{item.challenge}</code>
                        </td>
                        <td role="cell" className="record-timestamp">
                            <span className="field-label" aria-hidden="true">Expires at</span>
                            <ChallengeExpiry expiredAt={item.expiredAt} now={now} />
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
    )
}

function PasskeyTable({ passkeys, onDeleted }: {
    passkeys: RawPasskey[]
    onDeleted: () => Promise<void>
}) {
    return (
        <table className="passkey-table" role="table" aria-labelledby="passkeys-title">
            <thead className="visually-hidden">
                <tr>
                    <th scope="col">username</th><th scope="col">userId</th><th scope="col">credentialId</th>
                    <th scope="col">publicKey</th><th scope="col">createdAt</th>
                    <th scope="col">Actions</th>
                </tr>
            </thead>
            <tbody role="rowgroup">
                {passkeys.map((passkey) => (
                    <tr key={passkey.credentialId} role="row" className="record passkey-record">
                        <td role="cell" className="record-user">
                            <span className="field-label" aria-hidden="true">Username</span>
                            <strong>{passkey.username}</strong>
                        </td>
                        <td role="cell">
                            <span className="field-label" aria-hidden="true">User ID</span>
                            <code>{passkey.userId}</code>
                        </td>
                        <td role="cell" className="record-identifier">
                            <span className="field-label" aria-hidden="true">Credential ID</span>
                            <code>{passkey.credentialId}</code>
                        </td>
                        <td role="cell">
                            <span className="field-label" aria-hidden="true">Public key</span>
                            <span>{formatPublicKey(passkey.publicKey)}</span>
                        </td>
                        <td role="cell" className="record-timestamp">
                            <span className="field-label" aria-hidden="true">Registered at</span>
                            <span className="record-date">{formatDate(passkey.createdAt)}</span>
                        </td>
                        <td role="cell">
                            <PasskeyDeleteButton
                                credentialId={passkey.credentialId}
                                username={passkey.username}
                                onDeleted={onDeleted}
                            />
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
    )
}

function DebugOutput({ name, items }: { name: string; items: DebugItem[] }) {
    return (
        <section className="debug-section" aria-labelledby={`${name}-output`}>
            <h3 id={`${name}-output`} className="debug-title">{name} output</h3>
            {items.length === 0 && <p className="debug-empty">No output yet.</p>}
            {items.map((item) => (
                <div className="debug-row" key={item.variable}>
                    <div className="debug-meta">{item.variable} <span>{item.type}</span></div>
                    <pre className="debug-value">{item.value}</pre>
                </div>
            ))}
        </section>
    )
}

function Login() {
    const [username, setUsername] = useState('')
    const challengeRecords = useServerRecords<RawChallenge>('challenges')
    const passkeyRecords = useServerRecords<RawPasskey>('passkeys')
    const { items: challenges, refresh: fetchChallenges } = challengeRecords
    const { items: passkeys, refresh: fetchPasskeys } = passkeyRecords
    const [registerDebugItems, setRegisterDebugItems] = useState<DebugItem[]>([])
    const [loginDebugItems, setLoginDebugItems] = useState<DebugItem[]>([])
    const [isDeletingChallenges, setIsDeletingChallenges] = useState(false)
    const [challengeDeleteError, setChallengeDeleteError] = useState(false)

    const handleDeleteChallenges = async () => {
        setIsDeletingChallenges(true)
        setChallengeDeleteError(false)
        try {
            const response = await fetch('/api/challenges', {
                method: 'DELETE',
                headers: {
                    'Content-Type': 'application/json',
                },
            })

            if (!response.ok) {
                throw new Error('Failed to delete challenges')
            }

            await fetchChallenges()
        } catch {
            setChallengeDeleteError(true)
        } finally {
            setIsDeletingChallenges(false)
        }
    }

    // health check
    const handleHealthClick = async () => {
        const response = await fetch('/api/health', {
            method: 'GET',
            headers: {
                'Content-Type': 'application/json'
            },
        })
        console.log(response)
        alert(`${response.status}: ${response.statusText}`)
    }

    // simplewebauthn/browserを使わないパスキー登録
    const handleCustomRegisterClick = async () => {
        const response = await fetch('/api/challenge', {
            method: 'POST', 
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({username: username}),
        })
        //チャレンジ発行API
        const {challengeResponse} = await response.json()
        console.log('challengeResponse: ', challengeResponse)
        await fetchChallenges()
        const createOptions = toCreationOptions(challengeResponse)
        console.log('createOptions',createOptions)
        //パスキー作成
        const publicKeyCredential = await navigator.credentials.create({ publicKey: createOptions })
            .catch((error) => {
                console.error('Error creating credential:', error)
                alert('Error creating credential: ' + error)
                return null
            })
        console.log('publicKeyCredential: ', publicKeyCredential)

        if (!publicKeyCredential) {
            setRegisterDebugItems([
                { variable: 'challenge', type: 'string', value: challengeResponse.challenge },
                { variable: 'createOptions', type: 'PublicKeyCredentialCreationOptions', value: formatDebugValue(createOptions) },
                { variable: 'credential', type: 'null', value: 'null' },
            ])
            return
        }
        const registrationCredential = publicKeyCredential as PublicKeyCredential

        const res = registrationCredential.response as AuthenticatorAttestationResponse
        console.log('clientDataJSON: ', JSON.parse(new TextDecoder().decode(res.clientDataJSON)))
        console.log('response.attestationObject: ',    new Uint8Array(res.attestationObject))
        console.log('response.getAuthenticatorData():',new Uint8Array(res.getAuthenticatorData()))
        console.log('response.getPublicKey():',        new Uint8Array(res.getPublicKey() ?? new ArrayBuffer(0)))
        console.log('response.getPublicKeyAlgorithm():',res.getPublicKeyAlgorithm())
        console.log('response.getTransports():',        res.getTransports())

        //パスキー登録API
        const registerResponse = await fetch('/api/register', {
            method: 'POST', 
            headers: { 'Content-Type': 'application/json', },
            body: JSON.stringify({
                username,
                challenge: challengeResponse.challenge,
                credential: registrationCredential,
            }),
        })
        const registerResponseJson = await registerResponse.json()
        console.log('registerResponseJson: ', registerResponseJson)

        const attestationResponse = registrationCredential.response as AuthenticatorAttestationResponse
        const clientDataJSONDecoded = JSON.parse(new TextDecoder().decode(attestationResponse.clientDataJSON))
        const clientDataJSONRaw = encodeBase64Url(new Uint8Array(attestationResponse.clientDataJSON))
        const attestationObjectRaw = encodeBase64Url(new Uint8Array(attestationResponse.attestationObject))

        setRegisterDebugItems([
            { variable: 'challenge', type: 'string', value: challengeResponse.challenge },
            { variable: 'createOptions', type: 'PublicKeyCredentialCreationOptions', value: formatDebugValue(createOptions) },
            {
                variable: 'credential',
                type: 'PublicKeyCredential',
                value: formatDebugValue(getCredentialSummary(registrationCredential)),
            },
            {
                variable: 'clientDataJSON (decoded)',
                type: 'object',
                value: formatDebugValue(clientDataJSONDecoded),
            },
            {
                variable: 'clientDataJSON (raw base64)',
                type: 'string',
                value: clientDataJSONRaw,
            },
            {
                variable: 'attestationObject (raw base64)',
                type: 'string',
                value: attestationObjectRaw,
            },
            {
                variable: 'registerResponseJson',
                type: 'Record<string, unknown>',
                value: formatDebugValue(registerResponseJson),
            },
        ])

        await fetchPasskeys()
        await fetchChallenges()
    }

    // simplewebauthn/browserを使わないパスキーでのログイン
    const handleCustomPasskeyLogin = async () => {
        const challenge = await fetch('/api/challenge', {
            method: 'POST', 
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({username: ''}),
        })
        //チャレンジ発行
        // この時点ではusenameはまだわからない
        const {challengeResponse} = await challenge.json()
        console.log('challengeResponse: ', challengeResponse)
        await fetchChallenges()
        const requestOptions = toRequestOptions(challengeResponse)
        console.log('requestOptions',requestOptions)
        //パスキーでのログイン
        // credential.getの返り値に含まれるuserHandleを、サーバー側でuserIdとして使用する
        const credential = await navigator.credentials.get({ publicKey: requestOptions })
        console.log('credential: ', credential)

        if (!credential) {
            setLoginDebugItems([
                { variable: 'challenge', type: 'string', value: challengeResponse.challenge },
                { variable: 'getOptions', type: 'PublicKeyCredentialRequestOptions', value: formatDebugValue(requestOptions) },
                { variable: 'credential', type: 'null', value: 'null' },
            ])
            return
        }

        const loginResponse = await fetch('/api/login', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ challenge: challengeResponse.challenge, credential}),
        })
        const loginResponseJson = await loginResponse.json()
        console.log('loginResponseJson: ', loginResponseJson)

        setLoginDebugItems([
            { variable: 'challenge', type: 'string', value: challengeResponse.challenge },
            { variable: 'getOptions', type: 'PublicKeyCredentialRequestOptions', value: formatDebugValue(requestOptions) },
            {
                variable: 'credential',
                type: 'PublicKeyCredential',
                value: formatDebugValue(getCredentialSummary(credential)),
            },
            {
                variable: 'loginResponseJson',
                type: 'Record<string, unknown>',
                value: formatDebugValue(loginResponseJson),
            },
        ])

        if (loginResponseJson.verified) {
            await fetchChallenges()
            alert('Login successful')
        } else {
            alert('Login failed')
        }
    }

    const isRefreshing = challengeRecords.isLoading || passkeyRecords.isLoading

    return (
        <main className="login-layout">
            <header className="page-header">
                <h1 className="login-title">Passkey Sandbox</h1>
                <button type="button" className="quiet-button" onClick={handleHealthClick}>health</button>
            </header>

            <div className="button-container">
                <form className="register-container" onSubmit={(event) => {
                    event.preventDefault()
                    void handleCustomRegisterClick()
                }}>
                    <div className="username-field">
                        <label htmlFor="username">Username</label>
                        <input
                            type="text"
                            id="username"
                            name="username"
                            value={username}
                            onChange={(event) => setUsername(event.target.value)}
                            required
                        />
                    </div>
                    <button type="submit" className="primary-button">passkey register</button>
                </form>
                <button type="button" onClick={handleCustomPasskeyLogin}>passkey login</button>
            </div>

            <section aria-labelledby="records-title">
                <div className="section-header">
                    <h2 id="records-title">Server records</h2>
                    <button
                        type="button"
                        className="quiet-button"
                        disabled={isRefreshing}
                        onClick={() => void Promise.all([fetchChallenges(), fetchPasskeys()])}
                    >
                        {isRefreshing ? 'Refreshing…' : 'Refresh'}
                    </button>
                </div>
                <div className="passkey-table-panel">
                    <section className="table-group" aria-labelledby="challenges-title">
                        <header className="table-title-row">
                            <h3 className="table-title" id="challenges-title">
                                Challenges
                                {challenges !== null && <span className="record-count">{challenges.length}</span>}
                            </h3>
                            <button
                                type="button"
                                className="danger-button"
                                onClick={handleDeleteChallenges}
                                disabled={isDeletingChallenges || challengeRecords.isLoading || !challenges?.length}
                            >
                                {isDeletingChallenges ? 'deleting...' : 'delete all'}
                            </button>
                        </header>
                        <RecordStatus {...challengeRecords} name="challenges" />
                        {challengeDeleteError && <p className="record-error delete-error" role="alert">Could not delete challenges.</p>}
                        {!!challenges?.length && <ChallengeTable challenges={challenges} />}
                    </section>
                    <section className="table-group" aria-labelledby="passkeys-title">
                        <header className="table-title-row">
                            <h3 className="table-title" id="passkeys-title">
                                Passkeys
                                {passkeys !== null && <span className="record-count">{passkeys.length}</span>}
                            </h3>
                        </header>
                        <RecordStatus {...passkeyRecords} name="passkeys" />
                        {!!passkeys?.length && <PasskeyTable passkeys={passkeys} onDeleted={fetchPasskeys} />}
                    </section>
                </div>
            </section>

            <section aria-labelledby="output-title">
                <div className="section-header">
                    <h2 id="output-title">WebAuthn output</h2>
                </div>
                <div className="debug-panel">
                    <DebugOutput name="register" items={registerDebugItems} />
                    <DebugOutput name="login" items={loginDebugItems} />
                </div>
                <details className="snippet-panel">
                    <summary>Credentials API examples</summary>
                    <div className="snippet-grid">
                        <pre className="snippet-block">{createArgumentSnippet}</pre>
                        <pre className="snippet-block">{getArgumentSnippet}</pre>
                    </div>
                </details>
            </section>
        </main>
    )
}

export default Login
