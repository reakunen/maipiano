type Player = {
  destroy(): void
  getDuration(): number
  pauseVideo(): void
  loadVideoById(clip: { videoId: string; startSeconds: number; endSeconds: number }): void
}
type PlayerEvent = { target: Player; data: number }
type PlayerAPI = {
  Player: new (
    element: HTMLElement,
    options: {
      host: string
      videoId: string
      playerVars: { origin: string; playsinline: number; start: number; rel: number }
      events: {
        onReady(event: PlayerEvent): void
        onStateChange(event: PlayerEvent): void
        onError(): void
      }
    },
  ) => Player
}
type PlayerWindow = Window & { YT?: PlayerAPI; onYouTubeIframeAPIReady?: () => void }
let loading: Promise<PlayerAPI> | undefined

// Install the official player only after the user requests a preview.
export function loadPlayer() {
  const host = window as PlayerWindow
  if (host.YT?.Player) return Promise.resolve(host.YT)
  if (loading) return loading
  loading = new Promise<PlayerAPI>((resolve, reject) => {
    const script = document.createElement('script')
    const previous = host.onYouTubeIframeAPIReady
    const timeout = window.setTimeout(fail, 15000)
    function fail() {
      clearTimeout(timeout)
      script.remove()
      host.onYouTubeIframeAPIReady = previous
      loading = undefined
      reject(new Error('Could not load YouTube.'))
    }
    host.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout)
      host.onYouTubeIframeAPIReady = previous
      if (host.YT?.Player) resolve(host.YT)
      else fail()
      previous?.()
    }
    script.onerror = fail
    script.src = 'https://www.youtube.com/iframe_api'
    document.head.append(script)
  })
  return loading
}

export type { Player }
