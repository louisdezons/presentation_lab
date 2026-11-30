(() => {
  function typeset() {
    const slides = document.querySelector('.reveal .slides');
    if (!slides || !window.renderMathInElement) return;
    renderMathInElement(slides, {
      delimiters: [
        {left:'$$', right:'$$', display:true},
        {left:'$', right:'$', display:false},
        {left:'\\(', right:'\\)', display:false},
        {left:'\\[', right:'\\]', display:true}
      ],
      ignoredClasses:['katex'], throwOnError:false, trust:false
    });
    if (window.Reveal?.isReady()) Reveal.layout();
  }
  typeset();
  window.Reveal?.on('ready', typeset);
  window.Reveal?.on('slidechanged', typeset);
})();
