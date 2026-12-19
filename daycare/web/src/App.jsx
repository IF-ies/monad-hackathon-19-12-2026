import { useEffect, useState } from 'react'
import { createPublicClient, http } from 'viem'
import { monadTestnet } from 'viem/chains'

const client = createPublicClient({
  chain: monadTestnet,
  transport: http(),
})

export default function App() {
  const [blockNumber, setBlockNumber] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    client
      .getBlockNumber()
      .then((n) => setBlockNumber(n.toString()))
      .catch((err) => setError(err.message))
  }, [])

  return (
    <main>
      <h1>daycare</h1>
      <p>Chain: {monadTestnet.name}</p>
      <p>Chain ID: {monadTestnet.id}</p>
      <p>
        Latest Block:{' '}
        {error ? `Error: ${error}` : blockNumber ?? 'Loading...'}
      </p>
    </main>
  )
}
