import { useState } from 'react'

type PasskeyDeleteButtonProps = {
  credentialId: string
  username: string
  onDeleted: () => Promise<void>
}

export default function PasskeyDeleteButton({ credentialId, username, onDeleted }: PasskeyDeleteButtonProps) {
  const [isDeleting, setIsDeleting] = useState(false)
  const [hasError, setHasError] = useState(false)

  const handleDelete = async () => {
    setIsDeleting(true)
    setHasError(false)
    try {
      const response = await fetch(`/api/passkeys/${encodeURIComponent(credentialId)}`, { method: 'DELETE' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      await onDeleted()
    } catch {
      setHasError(true)
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className="danger-button"
        aria-label={`Delete passkey for ${username}`}
        disabled={isDeleting}
        onClick={handleDelete}
      >
        {isDeleting ? 'Deleting…' : 'Delete'}
      </button>
      {hasError && <p className="delete-error" role="alert">Could not delete passkey.</p>}
    </>
  )
}
