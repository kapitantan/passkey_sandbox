// import base64url from 'base64url'
// const decodeBase64Url = (value: Base64URLString): Uint8Array<ArrayBuffer> => Uint8Array.from(base64url.toBuffer(value))
import type { RegisterChallengeResponse } from './models'
import { Buffer } from 'buffer'
import { useEffect, useState } from 'react'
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
    publicKey?: { type?: string; data?: number[] } | string | null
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


function Login() {
    const [username, setUsername] = useState('')
    const [challenges, setChallenges] = useState<RawChallenge[]>([])
    const [passkeys, setPasskeys] = useState<RawPasskey[]>([])
    const [registerDebugItems, setRegisterDebugItems] = useState<DebugItem[]>([])
    const [loginDebugItems, setLoginDebugItems] = useState<DebugItem[]>([])
    const [isDeletingChallenges, setIsDeletingChallenges] = useState(false)

    const fetchPasskeys = async () => {
        const response = await fetch('/api/passkeys', {
            method: 'GET',
            headers: {
                'Content-Type': 'application/json',
            },
        })

        const data = await response.json()
        setPasskeys(data.passkeys ?? [])
    }

    const fetchChallenges = async () => {
        const response = await fetch('/api/challenges', {
            method: 'GET',
            headers: {
                'Content-Type': 'application/json',
            },
        })

        const data = await response.json()
        setChallenges(data.challenges ?? [])
    }

    const handleDeleteChallenges = async () => {
        setIsDeletingChallenges(true)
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
        } catch (error) {
            console.error(error)
            alert('challenge deletion failed')
        } finally {
            setIsDeletingChallenges(false)
        }
    }

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- State updates occur only after both fetch promises yield.
        void Promise.all([fetchPasskeys(), fetchChallenges()])
    }, [])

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

    return (
        <>
            <h1 className="login-title">login</h1>
            <div className="login-layout">
                <div className="button-container">
                    <button onClick={handleHealthClick}>health</button>
                    <div className="register-container">
                        <form onSubmit={(e) => {
                            e.preventDefault()
                            handleCustomRegisterClick()
                        }}>
                        <button type="submit">passkey register</button>
                        <input 
                            type="text" 
                            id="username" 
                            name="username" 
                            value={username} 
                            onChange={(e) => 
                                setUsername(e.target.value)
                            } 
                            required
                        />
                        </form>
                    </div>
                    <button onClick={handleCustomPasskeyLogin}>passkey login</button>
                    <div className="debug-panel">
                        <div className="debug-section">
                            <div className="debug-title">register output</div>
                            {registerDebugItems.length === 0 && <div className="debug-empty">no output yet</div>}
                            {registerDebugItems.map((item) => (
                                <div className="debug-row" key={`register-${item.variable}`}>
                                    <div className="debug-meta">{item.variable} : {item.type}</div>
                                    <pre className="debug-value">{item.value}</pre>
                                </div>
                            ))}
                        </div>
                        <div className="debug-section">
                            <div className="debug-title">login output</div>
                            {loginDebugItems.length === 0 && <div className="debug-empty">no output yet</div>}
                            {loginDebugItems.map((item) => (
                                <div className="debug-row" key={`login-${item.variable}`}>
                                    <div className="debug-meta">{item.variable} : {item.type}</div>
                                    <pre className="debug-value">{item.value}</pre>
                                </div>
                            ))}
                        </div>
                    </div>
                    <div className="snippet-panel">
                        <pre className="snippet-block">{createArgumentSnippet}</pre>
                        <pre className="snippet-block">{getArgumentSnippet}</pre>
                    </div>
                </div>

                <div className="passkey-table-panel">
                    <div className="table-group">
                        <div className="table-title-row">
                            <div className="table-title">challenge table</div>
                            <button
                                type="button"
                                onClick={handleDeleteChallenges}
                                disabled={isDeletingChallenges || challenges.length === 0}
                            >
                                {isDeletingChallenges ? 'deleting...' : 'delete all'}
                            </button>
                        </div>
                        <table className="passkey-table">
                            <thead>
                                <tr>
                                    <th>username</th>
                                    <th>challenge</th>
                                    <th>expiredAt</th>
                                </tr>
                            </thead>
                            <tbody>
                                {challenges.length === 0 && (
                                    <tr>
                                        <td colSpan={3}>no challenges</td>
                                    </tr>
                                )}
                                {challenges.map((item) => (
                                    <tr key={item.challenge}>
                                        <td>{item.username || '-'}</td>
                                        <td>{item.challenge}</td>
                                        <td>{formatDate(item.expiredAt)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <div className="table-group">
                        <div className="table-title">passkey table</div>
                    <table className="passkey-table">
                        <thead>
                            <tr>
                                <th>username</th>
                                <th>userId</th>
                                <th>credentialId</th>
                                <th>publicKey</th>
                                <th>createdAt</th>
                                <th>Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {passkeys.length === 0 && (
                                <tr>
                                    <td colSpan={6}>no passkeys</td>
                                </tr>
                            )}
                            {passkeys.map((passkey) => (
                                <tr key={passkey.credentialId}>
                                    <td>{passkey.username}</td>
                                    <td>{passkey.userId}</td>
                                    <td>{passkey.credentialId}</td>
                                    <td>{formatPublicKey(passkey.publicKey)}</td>
                                    <td>{formatDate(passkey.createdAt)}</td>
                                    <td>
                                        <PasskeyDeleteButton
                                            credentialId={passkey.credentialId}
                                            username={passkey.username}
                                            onDeleted={fetchPasskeys}
                                        />
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    </div>
                </div>
            </div>
        </>
    )
}

export default Login
