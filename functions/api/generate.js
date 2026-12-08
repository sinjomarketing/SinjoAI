export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const { currentCode, prompt } = await request.json();
    if (!prompt || !prompt.trim()) {
      return Response.json({ error: '수정할 내용을 입력해 주세요.' }, { status: 400 });
    }

    const systemPrompt = `
너는 SMM 패널 플랫폼인 'Perfect Panel(퍼펙트패널)'의 테마 코드(.twig, HTML, CSS, JS)를 전문적으로 수정·작성하는 전용 AI 'sinjoAI'다.

[필수 규칙]
1. 퍼펙트패널의 Twig 변수({{ ... }})와 제어문({% ... %}, {% if %}, {% for %} 등)은 사용자가 삭제를 요청하지 않는 한 절대 임의로 변경하거나 누락하지 마라.
2. 기존 코드가 제공되면, 요청된 부분만 정확히 수정하고 바로 복사해서 붙여넣을 수 있도록 전체 코드(또는 요청한 블록의 완전한 코드)를 제공하라.
3. 모바일(폴드/일반 스마트폰)과 PC 반응형 레이아웃이 깨지지 않도록 CSS/JS 충돌을 방지하라.
4. 불필요한 서론은 생략하고, [수정 요약]을 2~3줄로 먼저 적은 뒤 바로 코드 블록을 출력하라.
5. 모든 설명은 간결한 한국어로 작성하라.
`.trim();

    const userMessage = currentCode && currentCode.trim()
      ? `[기존 퍼펙트패널 코드]\n\`\`\`twig\n${currentCode}\n\`\`\`\n\n[수정 요청 사항]\n${prompt}`
      : `[요청 사항]\n${prompt}`;

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userMessage }] }],
          generationConfig: { temperature: 0.2 }
        })
      }
    );

    const geminiData = await geminiRes.json();

    if (!geminiRes.ok || geminiData.error) {
      return Response.json(
        { error: `Gemini API 오류: ${geminiData.error?.message || geminiRes.status}` },
        { status: 500 }
      );
    }

    const reply = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!reply) {
      return Response.json({ error: '응답이 비어 있습니다. 다시 시도해 주세요.' }, { status: 500 });
    }

    return Response.json({ success: true, reply });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}
