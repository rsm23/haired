import { useState } from 'react'
import { ArrowRight, Braces, Bug, Check, Globe, Puzzle, WandSparkles } from 'lucide-react'

const samples = [
  {
    label: 'Failing test',
    icon: Bug,
    title: 'Sort scores in ascending order',
    code: 'const scores = [8, 12, 3]\nscores.sort()',
    result: 'Expected [3, 8, 12]   Received [12, 3, 8]',
    explanation: 'JavaScript sorts by string value by default. Pass a numeric comparator to put 12 after 8.',
    answer: 'scores.sort((a, b) => a - b)'
  },
  {
    label: 'Practice problem',
    icon: Braces,
    title: 'Remove duplicates in order',
    code: 'const ids = [4, 2, 4, 7, 2]\n// Keep the first of each ID',
    result: 'Expected [4, 2, 7]',
    explanation: 'A Set keeps the first occurrence of each ID in insertion order. Spread it back into an array.',
    answer: 'const unique = [...new Set(ids)]'
  }
] as const

export function TabExample() {
  const [active, setActive] = useState(0)
  const sample = samples[active] ?? samples[0]

  return (
    <figure className="tab-example" aria-label="Interactive example of a browser tab and the Haired answer overlay">
      <div className="sample-browser">
        <div className="sample-tabs" role="group" aria-label="Choose a sample tab">
          {samples.map(({ label, icon: Icon }, index) => (
            <button type="button" key={label} aria-pressed={index === active} onClick={() => setActive(index)}>
              <Icon aria-hidden="true" />{label}
            </button>
          ))}
          <Puzzle aria-hidden="true" />
        </div>
        <div className="sample-address" aria-hidden="true">
          <Globe /> practice.example / javascript
        </div>
        <div className="sample-viewport">
          <h2>{sample.title}</h2>
          <code>{sample.code}</code>
          <samp>{sample.result}</samp>
        </div>
      </div>
      <div className="sample-answer" aria-live="polite">
        <span><WandSparkles aria-hidden="true" /> Haired <small>Fast</small></span>
        <p>{sample.explanation}</p>
        <code>{sample.answer}</code>
      </div>
      <figcaption>Switch sample tabs to try the demo. This page never captures your screen.</figcaption>
    </figure>
  )
}

const setupImages = [
  {
    label: 'Desktop settings',
    file: 'setup',
    alt: 'Browser tab capture in Shortcuts with Open extension folder and Copy pairing code',
    width: 830,
    height: 351
  },
  {
    label: 'Extension options',
    file: 'options',
    alt: 'Connect Haired options with the pairing code field and permission button',
    width: 720,
    height: 570
  }
] as const

export function ExtensionSetup({ guideUrl }: { guideUrl: string }) {
  const [active, setActive] = useState(0)
  const shot = setupImages[active] ?? setupImages[0]
  const src = `${import.meta.env.BASE_URL}assets/haired-tab-${shot.file}.png`

  return (
    <section className="extension-setup section-grid" id="extension" aria-labelledby="extension-title">
      <div className="section-heading">
        <h2 id="extension-title">Capture a tab in Chrome or Edge</h2>
        <p>
          Haired Tab Capture comes with <a href="#downloads">Haired for macOS and Windows</a>.
          Pair it once to capture the visible page without the address bar, tab strip, or other windows.
          Region capture works without the extension.
        </p>
      </div>
      <div className="setup-layout">
        <ol>
          <li>
            <h3>Find the extension folder</h3>
            <p>In Haired, go to Settings → Shortcuts. Under Browser tab capture, choose <strong>Open extension folder</strong>.</p>
          </li>
          <li>
            <h3>Load it in your browser</h3>
            <p>Open <code>chrome://extensions</code> in Chrome 120+ or <code>edge://extensions</code> in Edge.
              Enable Developer mode, choose <strong>Load unpacked</strong> and select that folder.</p>
          </li>
          <li>
            <h3>Pair with Haired</h3>
            <p>Choose <strong>Copy pairing code</strong> in Haired. Click the extension icon, paste the code,
              and choose <strong>Connect and enable tab capture</strong>. Review the site access request.
              Check for <strong>Extension connected</strong> in Shortcuts.</p>
          </li>
        </ol>
        <figure>
          <div className="setup-switch" role="group" aria-label="View setup screenshots">
            {setupImages.map(({ label }, index) => (
              <button key={label} type="button" aria-pressed={active === index} onClick={() => setActive(index)}>
                {label}
              </button>
            ))}
          </div>
          <a href={src} target="_blank" rel="noreferrer" aria-label={`Enlarge ${shot.label} screenshot in a new tab`}>
            <img src={src} width={shot.width} height={shot.height} alt={shot.alt} loading="lazy" />
          </a>
        </figure>
      </div>
      <div className="capture-keys">
        <div>
          <h3>Press the shortcut, then click a tab</h3>
          <p>Look for the TAB badge, then click the current tab or another web tab within 30 seconds. Returning focus to the
            browser can capture the active tab. Press <kbd>Esc</kbd> first to cancel.</p>
        </div>
        <dl>
          <div><dt>macOS</dt><dd><kbd>Cmd</kbd><kbd>Option</kbd><kbd>Shift</kbd><kbd>T</kbd></dd></div>
          <div><dt>Windows</dt><dd><kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>Shift</kbd><kbd>T</kbd></dd></div>
        </dl>
      </div>
      <div className="extension-links">
        <span><Check aria-hidden="true" /> Uses your provider, default instruction, Fast or Deep mode, and Interview Mode settings.</span>
        <a className="text-link" href={guideUrl}>Permissions and troubleshooting <ArrowRight /></a>
      </div>
    </section>
  )
}
