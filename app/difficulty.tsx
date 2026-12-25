import { playingLevels, type PlayingLevel } from '@/lib/score'

export function Difficulty({ level }: { level: PlayingLevel }) {
  return (
    <span className="level">
      <span aria-hidden="true" className="bars">
        {playingLevels.map((name, index) => (
          <i key={name} className={index <= playingLevels.indexOf(level) ? 'lit' : ''} />
        ))}
      </span>
      {level}
    </span>
  )
}
