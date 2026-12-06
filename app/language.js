const picker = document.getElementById('floating-language')
let selected = ''

window.languagePicker.onUpdate(({ language, enabled }) => {
  selected = language
  picker.value = selected
  picker.disabled = !enabled
})

window.languagePicker.listLanguages().then((languages) => {
  picker.replaceChildren(...Object.entries(languages).map(([code, label]) => new Option(label, code)))
  if (selected) picker.value = selected
})

picker.addEventListener('change', () => {
  const language = picker.value
  picker.value = selected
  window.languagePicker.choose(language)
})
