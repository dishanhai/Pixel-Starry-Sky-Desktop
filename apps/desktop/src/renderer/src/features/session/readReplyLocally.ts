export function readReplyLocally(
  text: string,
  locale: string,
  onError: () => void,
): null | string {
  const speech = window.speechSynthesis
  if (speech.speaking || speech.pending) {
    speech.cancel()
    return null
  }
  const voices = speech.getVoices().filter(voice => voice.localService)
  const language = /[\u3400-\u9fff]/u.test(text) ? 'zh' : locale.slice(0, 2)
  const voice = voices.find(v => v.lang.toLowerCase().startsWith(language)) ?? voices[0]
  if (!voice) {
    onError()
    return null
  }
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.voice = voice
  utterance.lang = voice.lang
  utterance.onerror = event => {
    if (event.error !== 'canceled' && event.error !== 'interrupted') onError()
  }
  speech.speak(utterance)
  return null
}
