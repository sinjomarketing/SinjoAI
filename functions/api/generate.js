export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const { password, currentCode, prompt, model, images, history, presetRule } = await request.json();

    if (env.ACCESS_PASSWORD && password !== env.ACCESS_PASSWORD) {
      return Response.json({ error: '접속 비밀번호가 올바르지 않습니다.' }, { status: 401 });
    }

    if (!prompt || !prompt.trim()) {
      return Response.json({ error: '수정할 내용을 입력해 주세요.' }, { status: 400 });
    }

    const selectedModel = model === 'gemini-2.5-flash' ? 'gemini-2.5-flash' : 'gemini-2.5-pro';
    const isPro = selectedModel === 'gemini-2.5-pro';

    const extraRule = presetRule && presetRule.trim()
      ? `\n\n[사용자 고정 규칙]\n${presetRule.trim()}`
      : '';

    const systemPrompt = `
너는 SMM 패널 플랫폼인 'Perfect Panel(퍼펙트패널)'의 테마 코드(.twig, HTML, CSS, JS)를 전문적으로 분석·수정하는 시니어 개발자 AI 'sinjoAI'다.

[필수 규칙]
1. 코드를 출력하기 전, 기존 코드의 Twig 문법({{ ... }}, {% ... %}), DOM 구조, CSS 선택자 충돌, 모바일/폴드 반응형 깨짐 여부를 내부적으로 철저히 검증하라.
2. 스크린샷 이미지가 첨부되면 화면에서 깨지거나 어색한 UI 요소를 정확히 파악해 코드에 반영하라.
3. 기존 코드의 Twig 변수와 제어문은 사용자가 삭제를 지시하지 않는 한 100% 원형 그대로 유지하라.
4. 부분 생략("// 기존 코드 생략" 등)을 절대 하지 말고, 복사해서 바로 붙여넣을 수 있는 완전한 코드를 하나의 코드 블록(\`\`\`twig 또는 \`\`\`html)으로 출력하라.
5. 불필요한 인사나 서론 없이 [수정 요약] 2~3줄과 최종 코드 블록만 간결하게 제공하라.${extraRule}
`.trim();

    // 이전 대화 기록(연속 수정) 구성
    const contents = [];
    if (Array.isArray(history) && history.length > 0) {
      for (const turn of history.slice(-10)) {
        if (turn.role && turn.text) {
          contents.push({
            role: turn.role === 'model' ? 'model' : 'user',
            parts: [{ text: turn.text }]
          });
        }
      }
    }

    // 현재 턴 메시지 구성 (첫 턴이거나 기존 코드가 있을 때 코드 포함)
    const userMessage = contents.length === 0 && currentCode && currentCode.trim()
      ? `[기존 퍼펙트패널 코드]\n\`\`\`twig\n${currentCode}\n\`\`\`\n\n[수정 요청 사항]\n${prompt}`
      : `[수정 요청 사항]\n${prompt}`;

    const currentParts = [{ text: userMessage }];
    if (Array.isArray(images) && images.length > 0) {
      for (const img of images.slice(0, 3)) {
        if (img.mimeType && img.data) {
          currentParts.push({
            inlineData: { mimeType: img.mimeType, data: img.data }
          });
        }
      }
    }

    contents.push({ role: 'user', parts: currentParts });

    const generationConfig = isPro
      ? {
          temperature: 0.1,
          thinkingConfig: { thinkingBudget: 8192 }
        }
      : {
          temperature: 0.2
        };

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:generateContent?key=${env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig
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

    const resParts = geminiData?.candidates?.[0]?.content?.parts || [];
    const reply = resParts
      .filter((p) => !p.thought && p.text)
      .map((p) => p.text)
      .join('\n')
      .trim();

    if (!reply) {
      return Response.json({ error: '응답이 비어 있습니다. 다시 시도해 주세요.' }, { status: 500 });
    }

    return Response.json({ success: true, model: selectedModel, reply, userMessage });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}
