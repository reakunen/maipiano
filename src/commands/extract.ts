import { extractYouTubeAudio } from '../utils/youtube-audio'

const args = process.argv.slice(2)
const usage = 'Usage: npm run extract-audio -- "<YouTube video URL>"'
if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
  console.log(usage)
  console.log('Use a video you have permission to download. MP3s go to output/youtube-audio/.')
} else if (args.length !== 1) {
  console.error(usage)
  process.exitCode = 1
} else {
  try {
    const output = await extractYouTubeAudio(args[0])
    console.log(`Audio extraction complete. Saved ${output}`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
