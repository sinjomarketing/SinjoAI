function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const { prompt } = await request.json();
    if (!prompt || !prompt.trim()) {
      return Response.json({ error: '만들고 싶은 앱 내용을 입력해 주세요.' }, { status: 400 });
    }

    // 1. sinjoAI 전용 시스템 프롬프트로 Gemini 호출
    const systemPrompt = `
너는 모바일 안드로이드 앱(WebView/Capacitor) 코드를 생성하는 전용 AI 'sinjoAI'다.
규칙:
1. 설명, 인사말, 마크다운 코드블록(\`\`\`html 등)을 절대 포함하지 말고 오직 <!DOCTYPE html>로 시작하는 순수 HTML 코드만 출력하라.
2. CSS와 JS를 모두 단일 HTML 파일 안에 포함하라. Tailwind CSS CDN(<script src="https://cdn.tailwindcss.com"></script>)을 사용해도 좋다.
3. 모바일 세로 화면(터치 UI, safe-area, 반응형)에 완벽하게 최적화하고, 데이터 저장이 필요하면 localStorage를 사용하라.
4. 모든 UI 텍스트는 자연스러운 한국어로 작성하라.
`.trim();

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.4 }
        })
      }
    );

    const geminiData = await geminiRes.json();
    let htmlCode = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || '';

    // 혹시 모를 마크다운 백틱 제거
    htmlCode = htmlCode.replace(/^```html\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();

    if (!htmlCode.includes('<html') && !htmlCode.includes('<!DOCTYPE')) {
      return Response.json({ error: 'AI 코드 생성에 실패했습니다. 다시 시도해 주세요.' }, { status: 500 });
    }

    // 2. GitHub 기존 www/index.html SHA 조회
    const owner = env.GITHUB_OWNER;
    const repo = env.GITHUB_REPO;
    const filePath = 'www/index.html';
    const apiUrl = `[https://api.github.com/repos/$](https://api.github.com/repos/$){owner}/${repo}/contents/${filePath}`;

    const ghHeaders = {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'sinjoAI-Builder'
    };

    let sha;
    const getRes = await fetch(apiUrl, { headers: ghHeaders });
    if (getRes.ok) {
      const fileData = await getRes.json();
      sha = fileData.sha;
    }

    // 3. GitHub에 코드 자동 커밋 (커밋 즉시 Actions APK 빌드 시작)
    const putRes = await fetch(apiUrl, {
      method: 'PUT',
      headers: { ...ghHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: `feat(sinjoAI): ${prompt.slice(0, 40)}`,
        content: utf8ToBase64(htmlCode),
        sha
      })
    });

    if (!putRes.ok) {
      const errText = await putRes.text();
      return Response.json({ error: `GitHub 푸시 실패: ${errText}` }, { status: 500 });
    }

    return Response.json({
      success: true,
      actionsUrl: `[https://github.com/$](https://github.com/$){owner}/${repo}/actions`,
      downloadUrl: `[https://github.com/$](https://github.com/$){owner}/${repo}/releases/download/latest/sinjoAI-app.apk`
    });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}
